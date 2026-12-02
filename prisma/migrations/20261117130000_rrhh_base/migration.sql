-- CreateTable
CREATE TABLE "Empleado" (
    "id" SERIAL NOT NULL,
    "dni" TEXT NOT NULL,
    "nombres" TEXT NOT NULL,
    "cargo" TEXT,
    "sueldoBase" DOUBLE PRECISION NOT NULL,
    "asignacion" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "fechaIngreso" TEXT NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "comisionPorcentaje" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "usuarioId" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Empleado_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AsistenciaDia" (
    "id" SERIAL NOT NULL,
    "empleadoId" INTEGER NOT NULL,
    "fecha" TEXT NOT NULL,
    "entrada" TEXT,
    "salida" TEXT,
    "tardanzaMinutos" INTEGER NOT NULL DEFAULT 0,
    "falta" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AsistenciaDia_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConfiguracionRRHH" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "horaEntrada" TEXT NOT NULL DEFAULT '08:00',
    "horaSalida" TEXT NOT NULL DEFAULT '17:00',
    "toleranciaMinutos" INTEGER NOT NULL DEFAULT 10,
    "diasLaborables" TEXT NOT NULL DEFAULT '1,2,3,4,5',
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ConfiguracionRRHH_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Empleado_dni_key" ON "Empleado"("dni");

-- CreateIndex
CREATE UNIQUE INDEX "Empleado_usuarioId_key" ON "Empleado"("usuarioId");

-- CreateIndex
CREATE INDEX "AsistenciaDia_fecha_idx" ON "AsistenciaDia"("fecha");

-- CreateIndex
CREATE UNIQUE INDEX "AsistenciaDia_empleadoId_fecha_key" ON "AsistenciaDia"("empleadoId", "fecha");

-- AddForeignKey
ALTER TABLE "Empleado" ADD CONSTRAINT "Empleado_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "Usuario"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AsistenciaDia" ADD CONSTRAINT "AsistenciaDia_empleadoId_fkey" FOREIGN KEY ("empleadoId") REFERENCES "Empleado"("id") ON DELETE CASCADE ON UPDATE CASCADE;

