-- CreateTable
CREATE TABLE "Planilla" (
    "id" SERIAL NOT NULL,
    "periodo" TEXT NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'ABIERTA',
    "totalNeto" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "totalComision" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cerradaAt" TIMESTAMP(3),
    "pagadaAt" TIMESTAMP(3),
    "numeroOperacion" TEXT,
    "cuentaFinancieraId" INTEGER,
    "usuarioId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Planilla_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PlanillaDetalle" (
    "id" SERIAL NOT NULL,
    "planillaId" INTEGER NOT NULL,
    "empleadoId" INTEGER NOT NULL,
    "sueldoBase" DOUBLE PRECISION NOT NULL,
    "asignacion" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "diasFalta" INTEGER NOT NULL DEFAULT 0,
    "faltasDescuento" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "tardanzaMinutos" INTEGER NOT NULL DEFAULT 0,
    "tardanzaDescuento" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "comision" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "cobradoPeriodo" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "otrosDescuentos" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "neto" DOUBLE PRECISION NOT NULL DEFAULT 0,

    CONSTRAINT "PlanillaDetalle_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Planilla_periodo_key" ON "Planilla"("periodo");

-- CreateIndex
CREATE UNIQUE INDEX "PlanillaDetalle_planillaId_empleadoId_key" ON "PlanillaDetalle"("planillaId", "empleadoId");

-- AddForeignKey
ALTER TABLE "Planilla" ADD CONSTRAINT "Planilla_cuentaFinancieraId_fkey" FOREIGN KEY ("cuentaFinancieraId") REFERENCES "CuentaFinanciera"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Planilla" ADD CONSTRAINT "Planilla_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanillaDetalle" ADD CONSTRAINT "PlanillaDetalle_planillaId_fkey" FOREIGN KEY ("planillaId") REFERENCES "Planilla"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PlanillaDetalle" ADD CONSTRAINT "PlanillaDetalle_empleadoId_fkey" FOREIGN KEY ("empleadoId") REFERENCES "Empleado"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

