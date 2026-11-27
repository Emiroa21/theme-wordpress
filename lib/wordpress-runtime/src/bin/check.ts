import { checkProject, formatCheckReport } from '../check/project.js';

const report = await checkProject();
console.log(formatCheckReport(report));
process.exit(report.ok ? 0 : 1);
