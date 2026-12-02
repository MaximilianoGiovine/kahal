-- CreateEnum
CREATE TYPE "WorshipMediaStatus" AS ENUM ('PROCESSING', 'READY', 'FAILED');

-- AlterEnum
ALTER TYPE "WorshipMediaKind" ADD VALUE 'DOCUMENT';

-- AlterEnum
ALTER TYPE "WorshipMediaPurpose" ADD VALUE 'PRESENTATION';

-- AlterEnum
ALTER TYPE "WorshipItemKind" ADD VALUE 'SLIDES';

-- AlterTable
ALTER TABLE "WorshipMedia" ADD COLUMN     "error" TEXT,
ADD COLUMN     "pageCount" INTEGER,
ADD COLUMN     "slideExt" TEXT,
ADD COLUMN     "status" "WorshipMediaStatus" NOT NULL DEFAULT 'READY',
ADD COLUMN     "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

