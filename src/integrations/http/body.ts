/**
 * Releases a body that will not be read. Not awaited: cancelling one branch
 * of a teed (cloned) body only settles once the other branch is cancelled too.
 */
export function discard(response: Response): void {
  response.body?.cancel().catch(() => {
    // The body is not needed; a failure to release it changes nothing.
  });
}
