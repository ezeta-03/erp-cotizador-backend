-- Depósito de detracciones como traslado: cuenta de la que sale el dinero.
ALTER TABLE "DetraccionPorDepositar" ADD COLUMN "cuentaOrigenId" INTEGER;

-- AddForeignKey
ALTER TABLE "DetraccionPorDepositar" ADD CONSTRAINT "DetraccionPorDepositar_cuentaOrigenId_fkey" FOREIGN KEY ("cuentaOrigenId") REFERENCES "CuentaFinanciera"("id") ON DELETE SET NULL ON UPDATE CASCADE;
