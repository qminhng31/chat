import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activeKnowledge, chatbotAssets, getScenario, searchKnowledge, systemInstructions,
} from '../src/modules/conversations/knowledge';

test('Vietnamese accented, unaccented and multi-topic questions retrieve the current facts', () => {
  for (const query of ['Có mang thú cưng và có dầu gội không?', 'co mang thu cung va co dau goi khong']) {
    const ids = searchKnowledge(query).map(row => row.id);
    assert.ok(ids.includes('pets'));
    assert.ok(ids.includes('toiletries'));
  }
  assert.ok(searchKnowledge('Nhà nhận chó không?').some(row => row.id === 'pets'));
  assert.ok(searchKnowledge('wifi and air conditioning').some(row => row.id === 'electronics'));
});

test('unknown questions and unconfirmed amenities are not reconstructed from historical documents', () => {
  assert.ok(activeKnowledge().length > 0);
  assert.deepEqual(searchKnowledge('xyzzyunknownword'), []);
  const electronics = activeKnowledge().find(row => row.id === 'electronics')!;
  assert.doesNotMatch(electronics.content, /máy phát|TV|máy chiếu/);
});

test('bedroom and toilet questions retrieve the room layout and both shared and private WCs', () => {
  for (const query of ['Nhà có mấy phòng ngủ và mấy WC?', 'co may giuong doi va phong cong dong?', 'bedroom double bed bathroom', 'co wc chung khong', 'nhà vệ sinh riêng nằm ở đâu?']) {
    const result = searchKnowledge(query);
    assert.equal(result[0]?.id, 'bedrooms');
    assert.match(result[0]!.content, /3 phòng ngủ.*6 giường đôi/);
    assert.match(result[0]!.content, /1 phòng có 1 giường đôi và nhà vệ sinh riêng/);
    assert.match(result[0]!.content, /1 phòng cộng đồng có 2 giường đôi/);
    assert.match(result[0]!.content, /1 phòng cộng đồng có 3 giường đôi/);
    assert.match(result[0]!.content, /Tổng cộng có 2 WC: 1 WC chung và 1 WC riêng trong phòng có 1 giường đôi/);
    assert.doesNotMatch(result[0]!.content, /không gian mở|không cửa|3 đệm|chưa được xác nhận/);
  }
  assert.ok(getScenario('TH-1')!.scenario.knowledge_ids.includes('bedrooms'));
});

test('current guest and host cancellation rules are retrieved together without the old blanket ban', () => {
  const policy = searchKnowledge('Chủ nhà hủy thì có hoàn toàn bộ không?')[0]!;
  assert.equal(policy.id, 'cancellation');
  assert.match(policy.content, /50% tiền cọc/);
  assert.match(policy.content, /chủ nhà hủy.*hoàn toàn bộ.*một tuần/);
  assert.doesNotMatch(policy.content, /đã cọc không hoàn|không hoàn, không hủy, không đổi/);
});

test('exact document IDs return complete independent topics without paths, citations or workflow instructions', () => {
  const selected = searchKnowledge('thông tin cần trả lời', '', chatbotAssets(), ['payment', 'contacts']);
  assert.deepEqual(new Set(selected.map(row => row.id)), new Set(['payment', 'contacts']));
  const payment = selected.find(row => row.id === 'payment')!;
  assert.match(payment.content, /QR mock/);
  assert.match(payment.content, /nhân viên đánh dấu thanh toán thành công/);
  assert.match(payment.content, /không cần nhắn lại hoặc gửi ảnh/);
  for (const row of activeKnowledge()) assert.doesNotMatch(row.content, /MB Bank|1234567890|Nguyen Thi Lan|số tài khoản|chủ tài khoản/);
  assert.match(selected.find(row => row.id === 'contacts')!.content, /0903096688.*0975945786/);
  for (const row of activeKnowledge()) {
    assert.equal(Object.hasOwn(row, 'sources'), false);
    assert.doesNotMatch(row.content, /product_docs|\.xlsx|\.md\b|cập nhật|tài liệu cũ|get_scenario|knowledge_search|depositAmount/);
  }
  assert.ok(!activeKnowledge().some(row => row.id === 'group-summary'));
});

test('approved free services and cleaning inclusion cannot retrieve the superseded charges', () => {
  const free = searchKnowledge('giá than đá loa lửa trại', '', chatbotAssets(), ['free-extras'])[0]!;
  assert.match(free.content, /đều miễn phí/);
  assert.doesNotMatch(free.content, /20\.000|250\.000|300\.000/);
  const price = searchKnowledge('vệ sinh', '', chatbotAssets(), ['calendar-price'])[0]!;
  assert.match(price.content, /300\.000đ\/đêm.*đã nằm trong giá thuê, không thu thêm/);
});

test('runtime loads the rules catalog, all general rules and backend-only events', () => {
  const assets=chatbotAssets(),instructions=systemInstructions(assets);
  const lines=instructions.split('\n').filter(line=>/^(TH|PS)-\d+ \|/.test(line));
  assert.equal(lines.length,29);assert.equal(assets.scenarios.rules.length,15);
  assert.equal(assets.scenarios.events.length,2);assert.equal(getScenario('TT-1'),undefined);
  assert.equal(getScenario('CS-036'),undefined);
  for(const scenario of assets.scenarios.scenarios)assert.ok(lines.includes(`${scenario.id} | ${scenario.name} | ${scenario.when}`));
  for(const rule of assets.scenarios.rules)assert.ok(instructions.includes(rule.instruction));
  assert.equal(getScenario('TH-4')!.scenario.steps.length,8);
});

test('workflow permissions preserve direct booking updates and remove approval request tools', () => {
  const result=getScenario('TH-7')!;
  assert.ok(result.scenario.allowed_pms_tools.includes('pms_update_reservation'));
  assert.equal(result.scenario.source.sheet,'TH');assert.equal(result.scenario.source.id,'TH-7');
  for(const scenario of chatbotAssets().scenarios.scenarios){
    assert.ok(!scenario.allowed_pms_tools.includes('pms_create_booking_request'));
    assert.ok(!scenario.allowed_pms_tools.includes('pms_cancel_reservation'));
  }
  assert.equal(getScenario('đổi ngày'),undefined);
});
