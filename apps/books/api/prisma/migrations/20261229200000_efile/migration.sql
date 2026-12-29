-- CreateTable
CREATE TABLE "EfileProfile" (
    "organizationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subjectId" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "secret" TEXT,
    "updatedBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EfileProfile_pkey" PRIMARY KEY ("organizationId","kind","subjectId")
);

-- CreateTable
CREATE TABLE "EfileAnswer" (
    "organizationId" TEXT NOT NULL,
    "topic" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "value" JSONB,
    "setBy" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EfileAnswer_pkey" PRIMARY KEY ("organizationId","topic","subject")
);

-- CreateTable
CREATE TABLE "EfilePaycheck" (
    "organizationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "payDate" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "importedBy" TEXT NOT NULL,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "EfilePaycheck_pkey" PRIMARY KEY ("organizationId","id")
);

-- CreateTable
CREATE TABLE "EfileFiling" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "form" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "quarter" INTEGER NOT NULL DEFAULT 0,
    "system" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "contentHash" TEXT NOT NULL,
    "gaps" TEXT[],
    "content" TEXT NOT NULL,
    "approval" JSONB,
    "receipt" TEXT,
    "note" TEXT,
    "createdBy" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "EfileFiling_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "EfilePaycheck_organizationId_payDate_idx" ON "EfilePaycheck"("organizationId", "payDate");

-- CreateIndex
CREATE INDEX "EfileFiling_organizationId_year_form_idx" ON "EfileFiling"("organizationId", "year", "form");

-- AddForeignKey
ALTER TABLE "EfileProfile" ADD CONSTRAINT "EfileProfile_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EfileAnswer" ADD CONSTRAINT "EfileAnswer_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EfilePaycheck" ADD CONSTRAINT "EfilePaycheck_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "EfileFiling" ADD CONSTRAINT "EfileFiling_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
