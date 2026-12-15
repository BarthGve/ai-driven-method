// Fixtures for src/lib/dm-semgrep.yml (JSX).
export function Comment({ body }) {
  // ruleid: dm-html-sink
  return <div dangerouslySetInnerHTML={{ __html: body }} />;
}

export function Safe({ body }) {
  // ok: dm-html-sink
  return <div>{body}</div>;
}
