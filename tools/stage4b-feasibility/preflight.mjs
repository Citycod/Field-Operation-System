// Standalone, read-only preparation check. No SDK, provisioning, .env loading or code execution.
import { pathToFileURL } from 'node:url';

export function inspectPrerequisites(env, nodeVersion) {
  const major = Number(nodeVersion.split('.')[0]);
  const required = [
    'VERCEL_TOKEN', 'STAGE4B_TEAM_ID', 'STAGE4B_PROJECT_ID', 'STAGE4B_REGION',
    'STAGE4B_SPEND_CEILING_USD', 'STAGE4B_RUNNER_IMAGE_DIGEST',
    'STAGE4B_RUNTIME_MANIFEST_SHA256',
  ];
  const checks = required.map(name => ({ name, present: Boolean(env[name]?.trim()) }));
  const supportedNode = major >= 20 && major < 23;
  return {
    mode: 'preflight-only', supportedNode, checks,
    configurationPresent: checks.every(check => check.present),
    // Presence is not authorization, verified configuration or proof of any security gate.
    liveExecutionAvailable: false,
    providerSecurityEvidence: 'NOT_RUN',
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const report = inspectPrerequisites(process.env, process.versions.node);
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.supportedNode && report.configurationPresent ? 0 : 2;
}
