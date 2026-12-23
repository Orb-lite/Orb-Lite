import * as React from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  FileText,
  RotateCcw,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import orbLiteLogoUrl from "@/assets/orb-lite-logo.png";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  FORMA_PAGO_LABELS,
  METODO_PAGO_LABELS,
  MONEDA_LABELS,
  OBJETO_IMP_LABELS,
  REGIMEN_FISCAL_LABELS,
  TIPO_COMPROBANTE_LABELS,
  TIPO_COMPROBANTE_TITLES,
  USO_CFDI_LABELS,
  buildCadenaOriginalTfd,
  formatCfdiHeaderDate,
  formatMoney,
  formatQty,
  labelWithDash,
  parseCfdiXml,
  type ParsedCfdi,
} from "@/lib/cfdi-xml";

export function CfdiOrbLitePdfPanel() {
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [dragActive, setDragActive] = React.useState(false);
  const [showPaste, setShowPaste] = React.useState(false);
  const [pasteText, setPasteText] = React.useState("");
  const [fileName, setFileName] = React.useState<string | null>(null);
  const [cfdi, setCfdi] = React.useState<ParsedCfdi | null>(null);
  const [qrUrl, setQrUrl] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [downloading, setDownloading] = React.useState(false);

  const loadXmlText = React.useCallback(async (xml: string, sourceName: string) => {
    setError(null);
    try {
      const parsed = parseCfdiXml(xml);
      setCfdi(parsed);
      setFileName(sourceName);
      setPasteText("");
      setShowPaste(false);
      const { generateSatQrDataUrl } = await import("@/lib/cfdi-pdf");
      const qr = await generateSatQrDataUrl(parsed);
      setQrUrl(qr);
      toast.success(
        parsed.timbre
          ? `CFDI cargado: ${parsed.timbre.uuid.slice(0, 8)}…`
          : "XML cargado (vista previa sin timbrar)",
      );
    } catch (err) {
      setCfdi(null);
      setQrUrl(null);
      setFileName(null);
      const msg = err instanceof Error ? err.message : "No se pudo leer el XML.";
      setError(msg);
      toast.error(msg);
    }
  }, []);

  const handleFile = React.useCallback(
    async (file: File | null | undefined) => {
      if (!file) return;
      if (!file.name.toLowerCase().endsWith(".xml")) {
        const msg = "Selecciona un archivo .xml original del SAT o de tu PAC.";
        setError(msg);
        toast.error(msg);
        return;
      }
      if (file.size > 2 * 1024 * 1024) {
        const msg = "El archivo XML es demasiado grande (máximo 2 MB).";
        setError(msg);
        toast.error(msg);
        return;
      }
      const text = await file.text();
      await loadXmlText(text, file.name);
    },
    [loadXmlText],
  );

  const handleDrop = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);
    const file = e.dataTransfer.files?.[0];
    await handleFile(file);
  };

  const handleDownload = async () => {
    if (!cfdi) return;
    setDownloading(true);
    try {
      const { downloadOrbLiteCfdiPdf } = await import("@/lib/cfdi-pdf");
      const savedName = await downloadOrbLiteCfdiPdf(cfdi);
      toast.success(`PDF descargado: ${savedName}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "No se pudo generar el PDF.");
    } finally {
      setDownloading(false);
    }
  };

  const handleReset = () => {
    setCfdi(null);
    setQrUrl(null);
    setFileName(null);
    setError(null);
    setPasteText("");
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const issuerName = cfdi?.emisor.nombre || "ORB-LITE";
  const docTitle = cfdi
    ? TIPO_COMPROBANTE_TITLES[cfdi.tipoDeComprobante] ?? "FACTURA"
    : "FACTURA";
  const docTypeLabel = cfdi
    ? TIPO_COMPROBANTE_LABELS[cfdi.tipoDeComprobante] ?? cfdi.tipoDeComprobante
    : "Ingreso";
  const serieFolio = cfdi ? [cfdi.serie, cfdi.folio].filter(Boolean).join("-") : "";

  return (
    <div className="space-y-5">
      {/* Encabezado y carga de XML */}
      <section className="rounded-xl border border-border bg-card p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-primary">
              <FileText className="h-4 w-4" />
              <p className="text-xs font-semibold uppercase tracking-[0.16em]">
                Plantilla Oficial ORB-LITE · CFDI 4.0
              </p>
            </div>
            <h3 className="font-display text-lg text-foreground">
              Generar PDF con el diseño oficial de ORB-LITE
            </h3>
            <p className="text-xs text-muted-foreground max-w-2xl">
              Sube el archivo <span className="font-mono text-foreground">.xml</span> descargado del{" "}
              <span className="font-medium text-foreground">portal del SAT</span> o de{" "}
              <span className="font-medium text-foreground">Facty</span>. Se procesa 100% en tu
              navegador y genera el PDF tamaño carta con logotipo, colores, sellos, cadena original y
              código QR oficial de verificación SAT.
            </p>
          </div>
          {cfdi ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={handleReset} className="gap-1.5">
                <RotateCcw className="h-3.5 w-3.5" />
                Otro XML
              </Button>
              <Button
                size="sm"
                onClick={handleDownload}
                disabled={downloading}
                className="gap-1.5 bg-[#9AE626] text-[#0F1B24] hover:bg-[#8cd420] font-semibold"
              >
                <Download className="h-3.5 w-3.5" />
                {downloading ? "Generando…" : "Descargar PDF ORB-LITE"}
              </Button>
            </div>
          ) : null}
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".xml,application/xml,text/xml"
          className="hidden"
          onChange={(e) => void handleFile(e.target.files?.[0])}
        />

        {!cfdi ? (
          <div className="space-y-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => void handleDrop(e)}
              onClick={() => fileInputRef.current?.click()}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  fileInputRef.current?.click();
                }
              }}
              className={`flex flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed p-8 text-center transition-colors cursor-pointer ${
                dragActive
                  ? "border-primary bg-primary/10"
                  : "border-border bg-background/40 hover:border-primary/60 hover:bg-background/70"
              }`}
            >
              <div className="flex h-11 w-11 items-center justify-center rounded-full bg-primary/15 text-primary">
                <Upload className="h-5 w-5" />
              </div>
              <p className="text-sm font-medium text-foreground">
                Arrastra tu archivo XML del SAT o haz clic para seleccionarlo
              </p>
              <p className="text-xs text-muted-foreground">
                Compatible con CFDI 4.0 y 3.3 (Ingreso, Egreso, Pago, Traslado, Nómina)
              </p>
            </div>

            <div className="flex items-center justify-between gap-2">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowPaste((v) => !v)}
                className="gap-1.5 text-xs"
              >
                <FileCode2 className="h-3.5 w-3.5" />
                {showPaste ? "Ocultar pegado de XML" : "O pegar el contenido XML directamente"}
              </Button>
            </div>

            {showPaste ? (
              <div className="space-y-2">
                <Textarea
                  rows={5}
                  value={pasteText}
                  onChange={(e) => setPasteText(e.target.value)}
                  placeholder='<?xml version="1.0" encoding="UTF-8"?><cfdi:Comprobante ...>'
                  className="font-mono text-xs"
                />
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    disabled={!pasteText.trim()}
                    onClick={() => void loadXmlText(pasteText, "xml-pegado.xml")}
                  >
                    Cargar XML
                  </Button>
                </div>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-foreground">
            <CheckCircle2 className="h-4 w-4 text-emerald-500 shrink-0" />
            <span className="font-medium">{fileName}</span>
            <Badge variant="outline">CFDI {cfdi.version}</Badge>
            <Badge variant={cfdi.timbre ? "default" : "secondary"}>
              {cfdi.timbre ? "Timbrado SAT" : "Sin timbrar"}
            </Badge>
            <span className="text-muted-foreground">
              · {cfdi.conceptos.length} concepto{cfdi.conceptos.length === 1 ? "" : "s"} ·{" "}
              {formatMoney(cfdi.total)} {cfdi.moneda}
            </span>
          </div>
        )}

        {error ? (
          <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-foreground">
            <AlertTriangle className="h-4 w-4 text-destructive shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        ) : null}
      </section>

      {/* Vista previa fiel del PDF */}
      {cfdi ? (
        <section className="overflow-x-auto rounded-xl border border-border bg-muted/30 p-3 sm:p-5">
          <div className="mx-auto w-full min-w-[680px] max-w-[816px] overflow-hidden rounded-md bg-white text-[#111827] shadow-xl ring-1 ring-black/10">
            {/* Header band */}
            <div className="flex items-center justify-between gap-6 bg-[#0F1B24] px-7 py-5 border-b-[5px] border-[#9AE626]">
              <div className="flex flex-col items-start gap-1">
                <img
                  src={orbLiteLogoUrl}
                  alt="ORB-LITE"
                  className="h-14 w-auto object-contain"
                />
                <p className="text-[10px] font-bold tracking-[0.14em] text-[#9AE626]">
                  GPS · WIALON · LOGÍSTICA
                </p>
                <p className="text-[11px] uppercase tracking-wide text-[#D6DEE7]">
                  {issuerName}
                </p>
              </div>
              <div className="text-right space-y-1">
                <h2 className="text-3xl font-extrabold tracking-tight text-white leading-none">
                  {docTitle}
                </h2>
                <p className="text-xs text-[#D6DEE7]">
                  CFDI {cfdi.version} — {docTypeLabel}
                  {serieFolio ? ` · ${serieFolio}` : ""}
                </p>
                <p className="text-[11px] text-[#CBD5E1]">{formatCfdiHeaderDate(cfdi.fecha)}</p>
                <div className="pt-1.5 inline-flex">
                  <span className="rounded bg-[#9AE626] px-3.5 py-1.5 text-xs font-extrabold text-[#0F1B24]">
                    Total {formatMoney(cfdi.total)} {cfdi.moneda}
                  </span>
                </div>
              </div>
            </div>

            {/* Body */}
            <div className="px-7 py-6 space-y-5">
              {/* Emisor / Receptor */}
              <div className="grid grid-cols-2 gap-4">
                <div className="rounded-md border border-[#D9E0E6] bg-[#F4F6F8] p-3.5 space-y-1">
                  <p className="border-b border-[#9AE626] pb-1 text-[10px] font-extrabold uppercase tracking-wider text-[#568F10]">
                    EMISOR
                  </p>
                  <p className="pt-1 text-xs font-bold text-[#111827]">{cfdi.emisor.nombre || "—"}</p>
                  <p className="text-[11px] text-[#52606D]">RFC: {cfdi.emisor.rfc || "—"}</p>
                  <p className="text-[11px] text-[#52606D]">
                    CP expedición: {cfdi.lugarExpedicion || "—"}
                  </p>
                  <p className="text-[11px] text-[#52606D]">
                    Régimen: {labelWithDash(cfdi.emisor.regimenFiscal, REGIMEN_FISCAL_LABELS)}
                  </p>
                </div>

                <div className="rounded-md border border-[#D9E0E6] bg-[#F4F6F8] p-3.5 space-y-1">
                  <p className="border-b border-[#9AE626] pb-1 text-[10px] font-extrabold uppercase tracking-wider text-[#568F10]">
                    RECEPTOR
                  </p>
                  <p className="pt-1 text-xs font-bold text-[#111827]">
                    {cfdi.receptor.nombre || "—"}
                  </p>
                  <p className="text-[11px] text-[#52606D]">RFC: {cfdi.receptor.rfc || "—"}</p>
                  <p className="text-[11px] text-[#52606D]">
                    CP fiscal: {cfdi.receptor.cp || "—"}
                  </p>
                  <p className="text-[11px] text-[#52606D]">
                    Régimen: {labelWithDash(cfdi.receptor.regimenFiscal, REGIMEN_FISCAL_LABELS)}
                  </p>
                  <p className="text-[11px] text-[#52606D]">
                    Uso CFDI: {labelWithDash(cfdi.receptor.usoCfdi, USO_CFDI_LABELS)}
                  </p>
                </div>
              </div>

              {/* Conceptos */}
              <div className="overflow-hidden border-b border-[#E5E9EE]">
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="bg-[#0F1B24] text-[10px] font-bold uppercase tracking-wider text-white">
                      <th className="w-16 py-2.5 text-center">CANT.</th>
                      <th className="py-2.5 pr-3">CONCEPTO</th>
                      <th className="w-28 py-2.5 text-right">P. UNIT.</th>
                      <th className="w-28 py-2.5 pr-3 text-right">IMPORTE</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cfdi.conceptos.map((it, idx) => {
                      const unitText = it.unidad
                        ? `${it.unidad} (${it.claveUnidad})`
                        : it.claveUnidad || "—";
                      const meta = [
                        `Clave ProdServ: ${it.claveProdServ || "—"}`,
                        unitText,
                        it.objetoImp
                          ? `Objeto de impuesto: ${OBJETO_IMP_LABELS[it.objetoImp] ?? it.objetoImp}`
                          : "",
                        it.noIdentificacion ? `No. Id: ${it.noIdentificacion}` : "",
                        it.descuento > 0 ? `Descuento: ${formatMoney(it.descuento)}` : "",
                      ]
                        .filter(Boolean)
                        .join(" | ");
                      return (
                        <tr key={idx} className="border-t border-[#E5E9EE] align-top">
                          <td className="py-3 text-center text-xs font-bold text-[#111827]">
                            {formatQty(it.cantidad)}
                          </td>
                          <td className="py-3 pr-3">
                            <p className="text-xs font-bold text-[#111827]">
                              {it.descripcion || "—"}
                            </p>
                            <p className="mt-0.5 text-[10px] text-[#52606D]">{meta}</p>
                          </td>
                          <td className="py-3 text-right text-xs text-[#111827]">
                            {formatMoney(it.valorUnitario)}
                          </td>
                          <td className="py-3 pr-3 text-right text-xs font-bold text-[#111827]">
                            {formatMoney(it.importe)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Datos de pago + Totales */}
              <div className="grid grid-cols-12 gap-5 items-start">
                <div className="col-span-7 rounded-md border border-[#D9E0E6] bg-[#F4F6F8] p-3.5 space-y-1.5 text-[11px]">
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#568F10]">
                    DATOS DE PAGO
                  </p>
                  <p className="text-[#52606D]">
                    Forma de pago:{" "}
                    <span className="font-bold text-[#111827]">
                      {labelWithDash(cfdi.formaPago, FORMA_PAGO_LABELS)}
                    </span>
                  </p>
                  <p className="text-[#52606D]">
                    Método de pago:{" "}
                    <span className="font-bold text-[#111827]">
                      {labelWithDash(cfdi.metodoPago, METODO_PAGO_LABELS)}
                    </span>
                  </p>
                  <p className="text-[#52606D]">
                    Moneda:{" "}
                    <span className="font-bold text-[#111827]">
                      {labelWithDash(cfdi.moneda, MONEDA_LABELS)}
                    </span>
                  </p>
                  {cfdi.tipoCambio && cfdi.tipoCambio !== "1" ? (
                    <p className="text-[#52606D]">
                      Tipo de cambio:{" "}
                      <span className="font-bold text-[#111827]">{cfdi.tipoCambio}</span>
                    </p>
                  ) : null}
                  {cfdi.condicionesDePago ? (
                    <p className="text-[#52606D]">
                      Condiciones:{" "}
                      <span className="font-bold text-[#111827]">{cfdi.condicionesDePago}</span>
                    </p>
                  ) : null}
                </div>

                <div className="col-span-5 overflow-hidden rounded-sm border border-[#D9E0E6] text-[11px]">
                  <div className="flex justify-between border-b border-[#E5E9EE] px-3 py-1.5">
                    <span className="text-[#52606D]">Subtotal</span>
                    <span className="font-bold text-[#111827]">{formatMoney(cfdi.subtotal)}</span>
                  </div>
                  {cfdi.descuento > 0 ? (
                    <div className="flex justify-between border-b border-[#E5E9EE] px-3 py-1.5">
                      <span className="text-[#52606D]">Descuento</span>
                      <span className="font-bold text-[#111827]">
                        -{formatMoney(cfdi.descuento)}
                      </span>
                    </div>
                  ) : null}
                  {cfdi.taxes.map((t, i) => (
                    <div
                      key={i}
                      className="flex justify-between border-b border-[#E5E9EE] px-3 py-1.5"
                    >
                      <span className="text-[#52606D]">{t.label}</span>
                      <span className="font-bold text-[#111827]">
                        {t.kind === "retencion" ? "-" : ""}
                        {formatMoney(t.importe)}
                      </span>
                    </div>
                  ))}
                  <div className="flex justify-between bg-[#9AE626] px-3 py-2 text-xs font-extrabold text-[#0F1B24]">
                    <span>TOTAL</span>
                    <span>{formatMoney(cfdi.total)}</span>
                  </div>
                </div>
              </div>

              {/* Certificación digital SAT */}
              <div className="space-y-2.5 pt-2">
                <p className="border-b-2 border-[#9AE626] pb-1 text-[10px] font-extrabold uppercase tracking-wider text-[#568F10]">
                  DATOS DE CERTIFICACIÓN DIGITAL SAT
                </p>

                {!cfdi.timbre ? (
                  <div className="rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                    Vista previa sin timbrar: este XML aún no contiene{" "}
                    <span className="font-mono">TimbreFiscalDigital</span> del SAT.
                  </div>
                ) : (
                  <>
                    <div className="space-y-1 text-[11px]">
                      <div className="flex justify-between gap-2">
                        <span className="text-[#52606D]">Folio Fiscal (UUID):</span>
                        <span className="font-mono font-bold text-[#111827]">
                          {cfdi.timbre.uuid}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[#52606D]">Fecha y hora de certificación:</span>
                        <span className="font-bold text-[#111827]">
                          {cfdi.timbre.fechaTimbrado}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[#52606D]">No. de serie CSD del emisor:</span>
                        <span className="font-mono font-bold text-[#111827]">
                          {cfdi.noCertificado}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[#52606D]">No. de serie certificado SAT:</span>
                        <span className="font-mono font-bold text-[#111827]">
                          {cfdi.timbre.noCertificadoSat}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-[#52606D]">RFC proveedor de certificación:</span>
                        <span className="font-mono font-bold text-[#111827]">
                          {cfdi.timbre.rfcProvCertif}
                        </span>
                      </div>
                    </div>

                    <div className="space-y-1">
                      <p className="text-[10px] font-bold text-[#52606D]">Sello digital del CFDI</p>
                      <p className="break-all rounded border border-[#D9E0E6] bg-[#F4F6F8] p-2 font-mono text-[8.5px] leading-snug text-[#111827]">
                        {cfdi.timbre.selloCfd || cfdi.sello || "—"}
                      </p>
                    </div>

                    <div className="space-y-1">
                      <p className="text-[10px] font-bold text-[#52606D]">Sello digital del SAT</p>
                      <p className="break-all rounded border border-[#D9E0E6] bg-[#F4F6F8] p-2 font-mono text-[8.5px] leading-snug text-[#111827]">
                        {cfdi.timbre.selloSat || "—"}
                      </p>
                    </div>

                    <div className="flex items-start gap-4 pt-1">
                      {qrUrl ? (
                        <img
                          src={qrUrl}
                          alt="Código QR de verificación SAT"
                          className="h-28 w-28 shrink-0 border border-[#D9E0E6] bg-white p-1"
                        />
                      ) : null}
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-[10px] font-bold text-[#52606D]">
                          Cadena original del complemento de certificación digital del SAT
                        </p>
                        <p className="break-all rounded border border-[#D9E0E6] bg-[#F4F6F8] p-2 font-mono text-[8.5px] leading-snug text-[#111827]">
                          {buildCadenaOriginalTfd(cfdi.timbre)}
                        </p>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Footer band */}
            <div className="border-t-[3px] border-[#9AE626] bg-[#0F1B24] py-2.5 text-center text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#9AE626]">
              ORB-LITE · RASTREO GPS SATELITAL · {issuerName}
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
