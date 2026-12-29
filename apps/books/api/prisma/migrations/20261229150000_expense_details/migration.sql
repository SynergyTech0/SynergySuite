-- CreateTable
CREATE TABLE "ExpenseDetail" (
    "expenseId" TEXT NOT NULL,
    "merchant" TEXT,
    "submittedBy" TEXT,
    "paidFromAccountId" TEXT,
    "reimbursable" BOOLEAN NOT NULL DEFAULT false,
    "decisionNote" TEXT,
    "journalId" TEXT,
    "reimbursedAt" TIMESTAMP(3),
    "reimbursementJournalId" TEXT,
    "reimbursementBatch" TEXT,

    CONSTRAINT "ExpenseDetail_pkey" PRIMARY KEY ("expenseId")
);

-- CreateTable
CREATE TABLE "ExpenseReceipt" (
    "id" TEXT NOT NULL,
    "expenseId" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "fileSize" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ExpenseReceipt_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ExpenseDetail_reimbursementBatch_idx" ON "ExpenseDetail"("reimbursementBatch");

-- CreateIndex
CREATE UNIQUE INDEX "ExpenseReceipt_expenseId_key" ON "ExpenseReceipt"("expenseId");

-- AddForeignKey
ALTER TABLE "ExpenseDetail" ADD CONSTRAINT "ExpenseDetail_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExpenseReceipt" ADD CONSTRAINT "ExpenseReceipt_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;
