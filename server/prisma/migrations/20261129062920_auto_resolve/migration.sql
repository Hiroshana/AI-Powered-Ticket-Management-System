-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "TicketStatus" ADD VALUE 'NEW' BEFORE 'OPEN';
ALTER TYPE "TicketStatus" ADD VALUE 'PROCESSING' BEFORE 'OPEN';

-- AlterTable
ALTER TABLE "ticket" ADD COLUMN     "resolvedByAi" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ticket_reply" ADD COLUMN     "fromAi" BOOLEAN NOT NULL DEFAULT false;
