/**
 * The text of an unexpected server error as a visitor may see it. The message stays (it is what lets an
 * owner fix a misconfiguration from the screen), but a connection string, a token-looking value, a file
 * path on the server or a stack frame is removed first; the full error still goes to the server log.
 */
export function publicErrorText(message) {
  return String(message ?? 'Unknown server error')
    .split('\n')[0]
    .replace(/\b(?:postgres(?:ql)?|mysql|libsql|mongodb(?:\+srv)?|redis|https?):\/\/[^\s"'<>]*@[^\s"'<>]*/gi, '<connection string>')
    .replace(/\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{8,}/g, '<key>')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '<token>')
    .replace(/(?:[A-Za-z]:\\|\\\\)[^\s"'<>:]+/g, '<path>')
    .replace(/(?<![\w.])\/(?:home|root|usr|var|opt|srv|app|tmp|Users|mnt)\/[^\s"'<>:]+/g, '<path>')
    .slice(0, 500);
}
