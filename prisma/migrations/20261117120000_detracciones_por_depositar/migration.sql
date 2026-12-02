-- CreateTable
CREATE TABLE "DetraccionPorDepositar" (
    "id" SERIAL NOT NULL,
    "comprobanteId" INTEGER NOT NULL,
    "origen" TEXT NOT NULL DEFAULT 'COBRO_TOTAL',
    "monto" DOUBLE PRECISION NOT NULL,
    "vencimiento" TIMESTAMP(3) NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'PENDIENTE',
    "depositadaAt" TIMESTAMP(3),
    "numeroOperacion" TEXT,
    "cuentaFinancieraId" INTEGER,
    "usuarioId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DetraccionPorDepositar_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "DetraccionPorDepositar_comprobanteId_idx" ON "DetraccionPorDepositar"("comprobanteId");

-- CreateIndex
CREATE INDEX "DetraccionPorDepositar_estado_vencimiento_idx" ON "DetraccionPorDepositar"("estado", "vencimiento");

-- AddForeignKey
ALTER TABLE "DetraccionPorDepositar" ADD CONSTRAINT "DetraccionPorDepositar_comprobanteId_fkey" FOREIGN KEY ("comprobanteId") REFERENCES "Comprobante"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetraccionPorDepositar" ADD CONSTRAINT "DetraccionPorDepositar_cuentaFinancieraId_fkey" FOREIGN KEY ("cuentaFinancieraId") REFERENCES "CuentaFinanciera"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DetraccionPorDepositar" ADD CONSTRAINT "DetraccionPorDepositar_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

