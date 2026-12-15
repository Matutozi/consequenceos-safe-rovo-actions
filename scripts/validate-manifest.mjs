import { validate } from '@forge/manifest';

const result = await validate(false, 'manifest.yml');
for (const item of result.errors) {
  const location = item.line ? `:${item.line}:${item.column ?? 1}` : '';
  console.error(`${item.level} manifest.yml${location} ${item.message}`);
}
if (!result.success) process.exit(1);
console.log('manifest.yml passes the Atlassian Forge schema validator');
