import { denyIfNoSession } from "@/lib/tareas/auth";
import { ensureConfigured } from "@/lib/tareas/store";
import { getArcaInvoice, readArcaConfig } from "@/lib/arca/store";
import { generateInvoicePdf, invoiceFileName } from "@/lib/arca/pdf";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(req, { params }) {
  const denied = await denyIfNoSession(req);
  if (denied) return denied;

  try {
    ensureConfigured();
    const { id } = await params;
    const [invoice, cfg] = await Promise.all([getArcaInvoice(id), readArcaConfig()]);
    if (!invoice) {
      return Response.json({ error: "Comprobante no encontrado." }, { status: 404 });
    }

    const pdf = await generateInvoicePdf(invoice, cfg);
    const url = new URL(req.url);
    const download = url.searchParams.get("download") === "1";
    const disposition = download ? "attachment" : "inline";

    return new Response(pdf, {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${disposition}; filename="${invoiceFileName(invoice)}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return Response.json(
      { error: e?.message || "No se pudo generar el PDF del comprobante." },
      { status: 500 }
    );
  }
}
