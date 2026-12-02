-- AlterEnum
ALTER TYPE "Permission" ADD VALUE 'WORSHIP_OPERATE';

-- CreateTable
CREATE TABLE "WorshipQuickMessages" (
    "userId" TEXT NOT NULL,
    "churchId" TEXT NOT NULL,
    "messages" TEXT[],
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WorshipQuickMessages_pkey" PRIMARY KEY ("userId","churchId")
);

-- AddForeignKey
ALTER TABLE "WorshipQuickMessages" ADD CONSTRAINT "WorshipQuickMessages_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "WorshipQuickMessages" ADD CONSTRAINT "WorshipQuickMessages_churchId_fkey" FOREIGN KEY ("churchId") REFERENCES "Church"("id") ON DELETE CASCADE ON UPDATE CASCADE;

