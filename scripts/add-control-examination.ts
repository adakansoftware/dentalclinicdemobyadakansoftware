import { loadEnvConfig } from "@next/env";
import { controlExaminationService } from "../prisma/control-examination";

async function main() {
  loadEnvConfig(process.cwd());
  const { prisma } = await import("../src/lib/prisma");

  try {
    await prisma.$transaction(async (transaction) => {
      const service = await transaction.service.upsert({
        where: { slug: controlExaminationService.slug },
        update: {},
        create: controlExaminationService,
      });
      const specialists = await transaction.specialist.findMany({
        where: { isActive: true },
        select: { id: true },
      });
      await transaction.specialistService.createMany({
        data: specialists.map(({ id }) => ({ specialistId: id, serviceId: service.id })),
        skipDuplicates: true,
      });
    });

    const service = await prisma.service.findUniqueOrThrow({
      where: { slug: controlExaminationService.slug },
      select: {
        nameTr: true,
        durationMinutes: true,
        isActive: true,
        _count: { select: { specialistServices: true } },
      },
    });
    console.log(JSON.stringify(service));
  } finally {
    await prisma.$disconnect();
  }
}

main().catch(() => {
  console.error("Kontrol Muayenesi eklenemedi. Veritabanı bağlantısını kontrol edin.");
  process.exitCode = 1;
});
