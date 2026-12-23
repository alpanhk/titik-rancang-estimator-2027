// Health check statis — identitas build NEXT (Putaran 6, skema proyek 6). Tidak memakai database/API eksternal.
export const dynamic = "force-static";
export function GET() {
  return Response.json({
    ok: true,
    app: "Titik Rancang Estimator NEXT",
    edition: "NEXT",
    putaran: 6,
    schema: 6,
  });
}
