"""Compile the approved workbook; validate everything before replacing the runtime snapshot."""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile
import argparse
import hashlib
import json
import os
import re
import tempfile
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
N = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
READ_STAY = ['pms_availability', 'pms_rates', 'pms_quote', 'pms_search_availability']
READ_BOOKING = ['pms_lookup_reservation', 'pms_get_reservation']
READ_HOLD = ['pms_get_hold', 'pms_get_payment']
POLICIES = {
    'TH-1': ([], ['identity', 'capacity', 'bedrooms']),
    'TH-2': (READ_STAY, []), 'TH-3': (READ_STAY, ['calendar-price']),
    'TH-4': (READ_STAY + READ_HOLD + ['pms_create_hold', 'pms_confirm_reservation', 'pms_create_payment'], ['payment']),
    'TH-5': (READ_HOLD + READ_BOOKING, ['payment']),
    'TH-6': (READ_STAY + READ_HOLD + READ_BOOKING + ['pms_update_hold', 'pms_cancel_hold'], []),
    'TH-7': (READ_BOOKING + ['pms_update_reservation'], []),
    'TH-8': ([], []), 'TH-9': ([], ['house-rules', 'cancellation', 'checkin-out']),
    'TH-10': (['pms_availability', 'pms_search_availability', 'pms_quote'], []),
    'TH-11': ([], []), 'TH-12': ([], ['food-transport', 'events', 'contacts']),
    'TH-13': ([], ['payment']), 'TH-14': ([], ['invoice']),
    'TH-15': (READ_HOLD, ['payment']), 'TH-16': (READ_HOLD + ['pms_cancel_hold'], []),
    'TH-17': ([], ['cancellation']), 'TH-18': (READ_BOOKING, []),
    'TH-19': ([], ['checkin-out', 'contacts']),
    'TH-21': (READ_STAY + READ_BOOKING + READ_HOLD + ['pms_create_hold', 'pms_confirm_reservation'], []),
    'TH-22': ([], ['contacts']), 'TH-23': ([], []),
    'PS-1': (READ_STAY, []), 'PS-2': ([], ['capacity']),
    'PS-3': (READ_STAY, []), 'PS-4': (READ_HOLD, []),
    'PS-5': (READ_BOOKING, []), 'PS-6': ([], []),
    'PS-7': (READ_HOLD + READ_BOOKING + ['pms_availability'], []),
}
DETAILS = ['check_in', 'check_out', 'guest_count']
REQUIRED = {
    'TH-4': {4: DETAILS + ['booker_name', 'booker_phone'], 5: DETAILS + ['booker_name', 'booker_phone']},
    'TH-3': {3: DETAILS}, 'TH-2': {4: DETAILS},
}


def workbook_rows(filename):
    sheets = {}
    with ZipFile(filename) as archive:
        strings = []
        if 'xl/sharedStrings.xml' in archive.namelist():
            strings = [''.join(t.text or '' for t in si.iter('{%s}t' % N['s']))
                       for si in ET.fromstring(archive.read('xl/sharedStrings.xml')).findall('s:si', N)]
        rels = {r.attrib['Id']: r.attrib['Target']
                for r in ET.fromstring(archive.read('xl/_rels/workbook.xml.rels'))}
        for sheet in ET.fromstring(archive.read('xl/workbook.xml')).findall('s:sheets/s:sheet', N):
            target = rels[sheet.attrib['{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id']]
            name = target.lstrip('/') if target.startswith('/') else str(PurePosixPath('xl') / target)
            rows = []
            for row in ET.fromstring(archive.read(name)).findall('s:sheetData/s:row', N):
                cells = {}
                for cell in row.findall('s:c', N):
                    raw = cell.find('s:v', N)
                    value = raw.text if raw is not None and raw.text else ''
                    if cell.attrib.get('t') == 's':
                        value = strings[int(value)] if value else ''
                    elif cell.attrib.get('t') == 'inlineStr':
                        value = ''.join(t.text or '' for t in cell.findall('.//s:t', N))
                    cells[re.sub(r'\d+', '', cell.attrib['r'])] = value.strip()
                if cells.get('A') and cells['A'] != 'ID':
                    rows.append((int(row.attrib['r']), cells))
            sheets[sheet.attrib['name']] = rows
    return sheets


def compile_rules(filename):
    sheets = workbook_rows(filename)
    for name in ['QĐ', 'TH', 'PS', 'TT']:
        if not sheets.get(name):
            raise ValueError('Thiếu sheet ' + name)
    all_ids = set()
    for name in ['QĐ', 'TH', 'PS', 'TT', 'Triển khai']:
        for row, cells in sheets.get(name, []):
            ident = cells['A']
            prefix = 'TK' if name == 'Triển khai' else name
            if not re.fullmatch(re.escape(prefix) + r'-\d+', ident) or int(ident.split('-')[1]) < 1 or ident in all_ids:
                raise ValueError('ID không hợp lệ/trùng tại %s!A%d: %s' % (name, row, ident))
            all_ids.add(ident)
    for name in ['QĐ', 'TH', 'PS', 'TT', 'Triển khai']:
        for row, cells in sheets.get(name, []):
            for value in cells.values():
                for ref in re.findall(r'(?:QĐ|TH|PS|TT|TK)-\d+', value):
                    if ref not in all_ids:
                        raise ValueError('Tham chiếu không tồn tại tại %s!%d: %s' % (name, row, ref))
    rules = [{'id': c['A'], 'name': c['B'], 'instruction': c['C']}
             for row, c in sheets['QĐ']]
    scenarios, events = [], []
    for name in ['TH', 'PS', 'TT']:
        for row, c in sheets[name]:
            ident = c['A']
            lines = c['C'].splitlines()
            steps = []
            for index, line in enumerate(lines, 1):
                match = re.fullmatch(r'%d\.\s+(.+)' % index, line.strip())
                if not match:
                    raise ValueError('Bước không tuần tự tại %s!C%d: %s' % (name, row, line))
                steps.append({'id': '%s:%d' % (ident, index), 'instruction': match.group(1),
                              'required_details': REQUIRED.get(ident, {}).get(index, [])})
            source = {'file': 'product_docs/rules.xlsx', 'sheet': name, 'row': row, 'id': ident}
            if name == 'TT':
                events.append({'id': ident, 'name': c['B'], 'steps': steps, 'source': source})
                continue
            if ident not in POLICIES:
                raise ValueError('Cần cấu hình quyền công cụ cho tình huống mới: ' + ident)
            tools, knowledge = POLICIES[ident]
            scenarios.append({'id': ident, 'name': c['B'], 'when': c['B'],
                              'priority': (0 if ident == 'TH-11' else 100) + int(ident.split('-')[1]),
                              'rule_ids': [r['id'] for r in rules], 'steps': steps,
                              'knowledge_ids': knowledge, 'allowed_pms_tools': tools,
                              'source': source})
    return {'version': 2, 'property_id': 'pond-villa',
            'source': {'file': 'product_docs/rules.xlsx', 'sha256': hashlib.sha256(Path(filename).read_bytes()).hexdigest()},
            'rules': rules, 'scenarios': scenarios, 'events': events}


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--input', type=Path, default=ROOT / 'product_docs/rules.xlsx')
    parser.add_argument('--output', type=Path, default=ROOT / 'backend/resources/chatbot/scenarios.json')
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    result = compile_rules(args.input)
    encoded = json.dumps(result, ensure_ascii=False, indent=2) + '\n'
    if args.check:
        if args.output.read_text(encoding='utf-8') != encoded:
            raise ValueError('Runtime rules chưa đồng bộ. Chạy npm run rules:import.')
    else:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile(dir=args.output.parent, mode='w', encoding='utf-8', delete=False) as stream:
            stream.write(encoded)
            temp = Path(stream.name)
        os.chmod(temp, 0o644)
        os.replace(temp, args.output)
    print('%d quy định, %d tình huống, %d sự kiện; %s' %
          (len(result['rules']), len(result['scenarios']), len(result['events']), 'đã kiểm tra' if args.check else 'đã nhập'))


if __name__ == '__main__':
    main()
