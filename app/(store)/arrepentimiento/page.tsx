import type { Metadata } from "next";
import Link from "next/link";
import { SITE } from "@/lib/config";
import { PageBanner } from "@/components/PageBanner";
import { FormArrepentimiento } from "@/components/FormArrepentimiento";

export const metadata: Metadata = {
  title: "Botón de arrepentimiento",
  description: `Arrepentite de una compra en ${SITE.name} dentro de los 10 días de recibida.`,
  alternates: { canonical: "/arrepentimiento/" },
};

export default function ArrepentimientoPage() {
  return (
    <>
      <PageBanner title="Botón de arrepentimiento" crumbs={[{ label: "Botón de arrepentimiento" }]} />
      <div className="container-page grid max-w-5xl gap-8 py-10 lg:grid-cols-[1fr_420px] lg:items-start">
        <div className="text-sm leading-relaxed text-ink sm:text-base">
          <p>
            Si compraste online, tenés <b>10 días corridos</b> para arrepentirte, contados desde que recibiste el
            pedido o desde la compra, lo que haya pasado último (art. 34 de la Ley 24.240). No tenés que
            explicarnos el motivo.
          </p>
          <h2 className="mt-6 font-display text-lg font-bold text-primary">Cómo sigue</h2>
          <ol className="mt-2 list-decimal space-y-2 pl-5">
            <li>Completás el formulario y te damos un código de solicitud.</li>
            <li>Te escribimos por WhatsApp para coordinar el retiro o el envío del producto. El costo corre por nuestra cuenta.</li>
            <li>Cuando lo recibimos, te devolvemos lo que pagaste por el mismo medio de pago.</li>
          </ol>
          <p className="mt-4">
            El producto tiene que volver cerrado, con su sello de seguridad intacto: al ser suplementos
            alimenticios, no podemos volver a venderlo si se abrió.
          </p>
          <p className="mt-4 text-muted">
            Si el producto llegó dañado, vencido o no es el que pediste, mirá{" "}
            <Link href="/terminos/#cambios" className="font-semibold text-primary underline">
              cambios y devoluciones
            </Link>
            .
          </p>
        </div>
        <FormArrepentimiento />
      </div>
    </>
  );
}
