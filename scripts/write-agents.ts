import { writeFileSync } from 'node:fs';
import { agentsFile } from '../agents/agents';

writeFileSync(new URL('../agents/agents.json', import.meta.url), `${JSON.stringify(agentsFile, null, 2)}\n`);
