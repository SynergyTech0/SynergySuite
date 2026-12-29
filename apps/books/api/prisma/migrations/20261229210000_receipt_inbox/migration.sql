-- CreateTable
CREATE TABLE "InboxReceipt" (
    "id" TEXT NOT NULL,
    "organizationId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'NEW',
    "kind" TEXT NOT NULL,
    "owner" TEXT NOT NULL DEFAULT 'UNSURE',
    "ownerSetBy" TEXT,
    "mailbox" TEXT,
    "sender" TEXT,
    "subject" TEXT,
    "receivedAt" TIMESTAMP(3),
    "vendor" TEXT,
    "vendorKey" TEXT NOT NULL DEFAULT '',
    "docNumber" TEXT,
    "docDate" TIMESTAMP(3) NOT NULL,
    "amount" DECIMAL(19,4),
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "paidWith" TEXT,
    "note" TEXT,
    "bankTransactionId" TEXT,
    "expenseId" TEXT,
    "handledBy" TEXT,
    "handledAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InboxReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InboxReceiptFile" (
    "id" TEXT NOT NULL,
    "receiptId" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InboxReceiptFile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "InboxReceipt_organizationId_status_idx" ON "InboxReceipt"("organizationId", "status");

-- CreateIndex
CREATE INDEX "InboxReceipt_organizationId_vendorKey_idx" ON "InboxReceipt"("organizationId", "vendorKey");

-- CreateIndex
CREATE INDEX "InboxReceipt_bankTransactionId_idx" ON "InboxReceipt"("bankTransactionId");

-- CreateIndex
CREATE UNIQUE INDEX "InboxReceipt_organizationId_sourceKey_key" ON "InboxReceipt"("organizationId", "sourceKey");

-- CreateIndex
CREATE INDEX "InboxReceiptFile_receiptId_idx" ON "InboxReceiptFile"("receiptId");

-- AddForeignKey
ALTER TABLE "InboxReceipt" ADD CONSTRAINT "InboxReceipt_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboxReceipt" ADD CONSTRAINT "InboxReceipt_bankTransactionId_fkey" FOREIGN KEY ("bankTransactionId") REFERENCES "BankTransaction"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InboxReceiptFile" ADD CONSTRAINT "InboxReceiptFile_receiptId_fkey" FOREIGN KEY ("receiptId") REFERENCES "InboxReceipt"("id") ON DELETE CASCADE ON UPDATE CASCADE;
