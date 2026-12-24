import { writeFileSync } from 'node:fs';
import { agentsJson } from '../agents/agents';

writeFileSync(new URL('../agents/agents.json', import.meta.url), agentsJson());
