import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';

const directory = path.resolve(__dirname, '../../../resources/chatbot');
const documentSchema = z.object({
  id: z.string().min(1), title: z.string().min(1), aliases: z.array(z.string()),
  content: z.string().min(1),
}).strict();
const contactSchema = z.object({ name: z.string().min(1), phone: z.string().regex(/^\d{10}$/) }).strict();
const knowledgeSchema = z.object({
  version: z.number().int().positive(), property_id: z.literal('pond-villa'),
  settings: z.object({
    capacity_ceiling_including_children: z.number().int().positive(),
    cleaning_fee_per_night: z.number().int().nonnegative(), calendar_includes_cleaning: z.boolean(),
    hotline: contactSchema, caretaker: contactSchema,
  }).strict(),
  documents: z.array(documentSchema).min(1),
}).strict();
export const scenarioIdSchema = z.string().regex(/^(?:TH|PS)-[1-9]\d*$/);
const ruleSchema = z.object({ id: z.string().regex(/^QĐ-\d+$/), name: z.string(), instruction: z.string().min(1) }).strict();
const sourceSchema = z.object({ file: z.literal('product_docs/rules.xlsx'), sheet: z.enum(['TH', 'PS', 'TT']),
  row: z.number().int().positive(), id: z.string() }).strict();
const stepSchema = z.object({ id: z.string().min(1), instruction: z.string().min(1),
  required_details: z.array(z.string()) }).strict();
const scenarioSchema = z.object({
  id: scenarioIdSchema, name: z.string().min(1), when: z.string().min(1),
  priority: z.number().int().nonnegative(), rule_ids: z.array(z.string()),
  steps: z.array(stepSchema).min(1),
  knowledge_ids: z.array(z.string()), allowed_pms_tools: z.array(z.string().regex(/^pms_/)),
  source: sourceSchema,
}).strict();
const scenariosSchema = z.object({
  version: z.literal(2), property_id: z.literal('pond-villa'),
  source: z.object({file: z.literal('product_docs/rules.xlsx'), sha256: z.string().regex(/^[a-f0-9]{64}$/)}).strict(),
  rules: z.array(ruleSchema).min(1),
  scenarios: z.array(scenarioSchema).min(1),
  events: z.array(z.object({id: z.string().regex(/^TT-\d+$/), name: z.string(), steps: z.array(stepSchema), source: sourceSchema}).strict()),
}).strict();

export const stayDetailsSchema = z.object({
  check_in: z.iso.date().optional(), check_out: z.iso.date().optional(),
  guest_count: z.number().int().min(1).max(10000).optional(),
  booker_name: z.string().trim().min(1).max(120).optional(),
  booker_phone: z.string().trim().regex(/^\+?[\d ().-]{8,24}$/).optional(),
  note: z.string().trim().max(1000).optional(),
  arrival_time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  company_name: z.string().trim().min(1).max(200).optional(),
  tax_code: z.string().trim().min(1).max(40).optional(),
  invoice_email: z.email().max(254).optional(),
  extra_nights: z.number().int().min(1).max(30).optional(),
  requested_changes: z.array(z.enum(['guest_count','note','arrival_time','dates','booker','early_checkin','late_checkout','cancellation','refund','other'])).max(10).optional(),
}).strict();
export const scenarioStateSchema = z.object({
  scenario_id: scenarioIdSchema, step_id: z.string().min(1),
  status: z.enum(['ACTIVE', 'WAITING_CUSTOMER', 'COMPLETE', 'WAITING_HUMAN']),
  details: stayDetailsSchema,
  clarification_count: z.number().int().min(0).max(2),
  rules_revision: z.string().optional(),
  ended_scenarios: z.array(scenarioIdSchema).default([]),
  suspended_steps: z.record(z.string(),z.string()).default({}),
}).strict();
export type ScenarioState = z.infer<typeof scenarioStateSchema>;
// Read old conversation memory without exposing the superseded fields in the tool schema.
const storedScenarioStateSchema = scenarioStateSchema.extend({
  details: stayDetailsSchema.extend({
    adults: z.number().int().min(1).max(100).optional(),
    children_ages: z.array(z.number().int().min(0).max(17)).max(100).optional(),
  }).transform(({ adults, children_ages, guest_count, ...details }) => ({
    ...details,
    ...(guest_count !== undefined ? { guest_count } : adults !== undefined && children_ages !== undefined
      ? { guest_count: adults + children_ages.length } : {}),
  })),
});
export function parseStoredScenarioState(value: unknown): ScenarioState | undefined {
  const parsed = storedScenarioStateSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  // Retire old workflow IDs while retaining customer facts in existing conversations.
  if (value && typeof value === 'object' && 'details' in value) {
    const legacy = value as Record<string, any>;
    const migrated = storedScenarioStateSchema.safeParse({...legacy, scenario_id:'TH-1',step_id:'TH-1:1',
      status:'ACTIVE',clarification_count:0,ended_scenarios:[],rules_revision:undefined});
    if(migrated.success)return migrated.data;
  }
  return undefined;
}
export type Scenario = z.infer<typeof scenarioSchema>;
export type KnowledgeChunk = z.infer<typeof documentSchema>;
export interface ChatbotAssets {
  prompt: string;
  knowledge: z.infer<typeof knowledgeSchema>;
  scenarios: z.infer<typeof scenariosSchema>;
}
let cached: { stamp: string; assets: ChatbotAssets } | undefined;

/** One source snapshot per turn; replacing files takes effect on the next turn. */
export function chatbotAssets(): ChatbotAssets {
  const files = ['system_prompt.txt', 'scenarios.json', 'knowledge.json'];
  const stamp = files.map(name => {
    const stat = statSync(path.join(directory, name));
    return `${stat.mtimeMs}:${stat.size}`;
  }).join('|');
  if (cached?.stamp === stamp) return cached.assets;
  const read = (name: string) => readFileSync(path.join(directory, name), 'utf8');
  const prompt = read('system_prompt.txt').trim();
  if (!prompt) throw new Error('System prompt is empty');
  const scenarios = scenariosSchema.parse(JSON.parse(read('scenarios.json')));
  const knowledge = knowledgeSchema.parse(JSON.parse(read('knowledge.json')));
  const unique = (ids: string[]) => new Set(ids).size === ids.length;
  if (!unique(scenarios.scenarios.map(s => s.id)) || !unique(scenarios.rules.map(r => r.id)) ||
      !unique(scenarios.events.map(c => c.id)) || !unique(knowledge.documents.map(d => d.id))) {
    throw new Error('Duplicate chatbot asset ID');
  }
  for (const scenario of scenarios.scenarios) {
    if (!unique(scenario.steps.map(s => s.id)) || scenario.steps.some(s => !s.id.startsWith(scenario.id + ':')) ||
        scenario.rule_ids.some(id => !scenarios.rules.some(r => r.id === id)) ||
        scenario.knowledge_ids.some(id => !knowledge.documents.some(d => d.id === id))) {
      throw new Error(`Invalid references in ${scenario.id}`);
    }
  }
  const assets = { prompt, scenarios, knowledge };
  cached = { stamp, assets };
  return assets;
}

export function systemInstructions(snapshot = chatbotAssets()): string {
  const catalog = [...snapshot.scenarios.scenarios].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id))
    .map(s => `${s.id} | ${s.name} | ${s.when}`).join('\n');
  const rules=snapshot.scenarios.rules.map(r=>`${r.id} — ${r.name}: ${r.instruction}`).join('\n');
  return `${snapshot.prompt}\n\nQUY ĐỊNH CHUNG TỪ RULES\n${rules}\n\nDANH MỤC SCENARIO — CHỈ ĐỂ CHỌN ID\n${catalog}`;
}

export function getScenario(id: string, snapshot = chatbotAssets()) {
  const scenario = snapshot.scenarios.scenarios.find(s => s.id === id);
  if (!scenario) return undefined;
  return {
    version: snapshot.scenarios.version,
    scenario: structuredClone(scenario),
    rules: snapshot.scenarios.rules.filter(r => scenario.rule_ids.includes(r.id)),
  };
}

const normalize = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '')
  .replace(/đ/g, 'd').replace(/Đ/g, 'D').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const stop = new Set('nha co khong thi la va cua cho minh ban toi mot nhung duoc voi can nay kia the nao bao gio gi o a nhe please the is are do does have you we i'.split(' '));
function tokens(value: string): string[] {
  return [...new Set(normalize(value).split(' ').filter(t => t.length > 1 && !stop.has(t)))];
}
const contains = (text: string, word: string) => (` ${text} `).includes(` ${word} `);

export function activeKnowledge(snapshot = chatbotAssets()): KnowledgeChunk[] {
  return snapshot.knowledge.documents;
}

/** Local retrieval over approved documents. Workflows are never included in this index. */
export function searchKnowledge(query: string, previousQuery = '', snapshot = chatbotAssets(), documentIds?: string[]): KnowledgeChunk[] {
  if (documentIds?.length) return snapshot.knowledge.documents.filter(d => documentIds.includes(d.id));
  const current = normalize(query), words = tokens(query), previous = tokens(previousQuery);
  if (!current) return [];
  const accented = query.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return snapshot.knowledge.documents.map(row => {
    const title = normalize(row.title + ' ' + row.aliases.join(' ')), body = normalize(row.content);
    const aliases = row.aliases.filter(alias => {
      const plain = normalize(alias);
      // Preserve “chó”: its unaccented form collides with the stop word “cho”.
      return (tokens(alias).length > 0 || current === plain || contains(accented, alias.toLowerCase())) && contains(current, plain);
    });
    const score = Math.min(aliases.length, 3) * 12 + words.reduce((sum, word) =>
      sum + (contains(title, word) ? 5 : contains(body, word) ? 1 : 0), 0);
    const context = previous.reduce((sum, word) => sum + (contains(title, word) ? 0.25 : 0), 0);
    return { row, score, rank: score + context };
  }).filter(result => result.score >= 5)
    .sort((a, b) => b.rank - a.rank || a.row.id.localeCompare(b.row.id))
    .slice(0, 5).map(({ row }) => row);
}

export function capacityCeiling(snapshot = chatbotAssets()): number {
  return snapshot.knowledge.settings.capacity_ceiling_including_children;
}
