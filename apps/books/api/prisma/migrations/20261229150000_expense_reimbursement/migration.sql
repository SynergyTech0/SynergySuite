-- AlterTable
ALTER TABLE "Expense" ADD COLUMN     "decisionNote" TEXT,
ADD COLUMN     "journalId" TEXT,
ADD COLUMN     "merchant" TEXT,
ADD COLUMN     "paidFromAccountId" TEXT,
ADD COLUMN     "reimbursable" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reimbursedAt" TIMESTAMP(3),
ADD COLUMN     "reimbursementBatch" TEXT,
ADD COLUMN     "reimbursementJournalId" TEXT,
ADD COLUMN     "submittedBy" TEXT;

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
CREATE UNIQUE INDEX "ExpenseReceipt_expenseId_key" ON "ExpenseReceipt"("expenseId");

-- AddForeignKey
ALTER TABLE "ExpenseReceipt" ADD CONSTRAINT "ExpenseReceipt_expenseId_fkey" FOREIGN KEY ("expenseId") REFERENCES "Expense"("id") ON DELETE CASCADE ON UPDATE CASCADE;
