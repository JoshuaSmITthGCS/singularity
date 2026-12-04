// §11.4 / RFC 9116: responsible vulnerability disclosure metadata served at
// /.well-known/security.txt.
export function GET() {
  const body = [
    "Contact: mailto:security@singularity-mkpl.tech",
    "Expires: 2027-01-01T00:00:00.000Z",
    "Preferred-Languages: en",
    "Canonical: https://singularity-mkpl.tech/.well-known/security.txt",
    "Policy: https://singularity-mkpl.tech/.well-known/security.txt",
    "",
  ].join("\n")

  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  })
}
