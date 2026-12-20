import { installAiFixture } from './ai-fixture';

if (process.env.NODE_ENV !== 'test') throw new Error('AI fixtures are restricted to test processes');
process.env.API_KEY = 'test-api-key';
process.env.AI_MODEL = 'test-model';
installAiFixture();
