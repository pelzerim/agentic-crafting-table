import { stripVTControlCharacters } from 'node:util';

/** Best-effort secret removal. Full recordings and transcripts stay local; no
 * redactor can classify every possible secret. */
export function redactSecrets(output: string): string {
  return stripVTControlCharacters(output)
    .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/g, '[redacted private key]')
    // Shell/JSON echoes can contain literal "\npassword=...": the preceding
    // letter n defeats a plain word boundary even though the value is sensitive.
    .replace(/(?:\b|\\[nrt])(?:api[_-]?key|access[_-]?token|auth(?:orization)?|password|passwd|secret|token|cookie)\b["']?\s*[:=]\s*[^\r\n]+/gi, '[redacted credential]')
    .replace(/\b[A-Za-z0-9_]*(?:TOKEN|SECRET|PASSWORD|PASSWD|API_?KEY|ACCESS_KEY|PRIVATE_KEY|CREDENTIALS?)[A-Za-z0-9_]*["']?\s*[:=]\s*[^\r\n]+/gi, '[redacted credential]')
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/-]+=*/gi, 'Bearer [redacted]')
    .replace(/\b(?:sk-ant-|sk-|sk_live_|sk_test_|gh[pousr]_|github_pat_|xox[baprs]-|glpat-)[A-Za-z0-9_-]{12,}/g, '[redacted token]')
    .replace(/\bAIza[0-9A-Za-z_-]{35}\b/g, '[redacted key]')
    .replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[redacted key]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[redacted token]')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/g, '$1[redacted]@')
    .replace(/\/(?:Users|home)\/[^/\s]+\//g, '~/')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '');
}
