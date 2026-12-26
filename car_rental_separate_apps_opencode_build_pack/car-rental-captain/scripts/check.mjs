import { execSync } from 'node:child_process';

const steps = [
  { name: 'Unit tests', cmd: 'npm test' },
  { name: 'TypeScript check', cmd: 'npx tsc --noEmit' },
];

for (const step of steps) {
  console.log(`\n▶ ${step.name}...`);
  execSync(step.cmd, { stdio: 'inherit' });
}

console.log('\n✅ Pilot release gate passed.');
