-- CreateTable
CREATE TABLE "PayCompany" (
    "organizationId" TEXT NOT NULL,
    "settings" JSONB,
    "offsetSecret" TEXT,
    "lastRun" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "updatedBy" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayCompany_pkey" PRIMARY KEY ("organizationId")
);

-- CreateTable
CREATE TABLE "PayPerson" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "workerKey" TEXT NOT NULL,
    "hrId" TEXT,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL DEFAULT '',
    "department" TEXT NOT NULL DEFAULT '',
    "startDate" TEXT,
    "endDate" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "inPayroll" BOOLEAN NOT NULL DEFAULT false,
    "setup" JSONB,
    "deductions" JSONB NOT NULL,
    "bankLast4" TEXT NOT NULL DEFAULT '',
    "bankType" TEXT NOT NULL DEFAULT 'checking',
    "bankSecret" TEXT,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PayPerson_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayRun" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "periodStart" TEXT NOT NULL,
    "periodEnd" TEXT NOT NULL,
    "payDate" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "offCycle" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "totals" JSONB NOT NULL,
    "note" TEXT NOT NULL DEFAULT '',
    "warnings" JSONB NOT NULL,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approvedBy" TEXT,
    "approvedAt" TIMESTAMP(3),
    "paidBy" TEXT,
    "paidAt" TIMESTAMP(3),
    "journalNumber" TEXT,
    "journalError" TEXT,

    CONSTRAINT "PayRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PayRunCheck" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "workerKey" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "hours" JSONB NOT NULL,
    "profile" JSONB NOT NULL,
    "result" JSONB NOT NULL,

    CONSTRAINT "PayRunCheck_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PayPerson_organizationId_workerKey_key" ON "PayPerson"("organizationId", "workerKey");

-- CreateIndex
CREATE UNIQUE INDEX "PayPerson_organizationId_email_key" ON "PayPerson"("organizationId", "email");

-- CreateIndex
CREATE INDEX "PayRun_organizationId_payDate_idx" ON "PayRun"("organizationId", "payDate");

-- CreateIndex
CREATE UNIQUE INDEX "PayRun_organizationId_number_key" ON "PayRun"("organizationId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "PayRunCheck_runId_personId_key" ON "PayRunCheck"("runId", "personId");

-- AddForeignKey
ALTER TABLE "PayCompany" ADD CONSTRAINT "PayCompany_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayPerson" ADD CONSTRAINT "PayPerson_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayRun" ADD CONSTRAINT "PayRun_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayRunCheck" ADD CONSTRAINT "PayRunCheck_runId_fkey" FOREIGN KEY ("runId") REFERENCES "PayRun"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PayRunCheck" ADD CONSTRAINT "PayRunCheck_personId_fkey" FOREIGN KEY ("personId") REFERENCES "PayPerson"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

