import { beforeEach, describe, expect, it, vi } from "vitest";

const database = vi.hoisted(() => ({
  specialist: { findUnique: vi.fn(), create: vi.fn() },
  service: { findUnique: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ prisma: database }));
vi.mock("@/lib/admin-mutation", () => ({
  runAdminMutation: async ({ execute }: { execute: () => Promise<unknown> }) => {
    await execute();
    return { success: true };
  },
}));
vi.mock("@/lib/upload-assets", () => ({
  IMAGE_INPUT_SCHEMA_MESSAGE: "Invalid image",
  isValidAssetInput: () => true,
  persistImageAsset: vi.fn(),
}));

import { createSpecialistAction } from "@/actions/specialists";

function specialistForm() {
  const data = new FormData();
  for (const [key, value] of Object.entries({
    slug: "dr-new-doctor",
    nameTr: "Yeni Doktor",
    nameEn: "New Doctor",
    titleTr: "Diş Hekimi",
    titleEn: "Dentist",
    biographyTr: "Yeni doktor biyografisi.",
    biographyEn: "New doctor biography.",
    isActive: "true",
  })) data.set(key, value);
  return data;
}

describe("new specialist service assignment", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    database.specialist.findUnique.mockResolvedValue(null);
    database.specialist.create.mockResolvedValue({ id: "new-doctor" });
  });

  it("assigns the existing control examination when creating a doctor", async () => {
    database.service.findUnique.mockResolvedValue({ id: "control-service" });
    await createSpecialistAction({ success: false }, specialistForm());
    expect(database.specialist.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        specialistServices: { create: { serviceId: "control-service" } },
      }),
    });
  });

  it("allows doctor creation when the control examination was deleted", async () => {
    database.service.findUnique.mockResolvedValue(null);
    const result = await createSpecialistAction({ success: false }, specialistForm());
    expect(result.success).toBe(true);
    expect(database.specialist.create.mock.calls[0][0].data.specialistServices).toBeUndefined();
  });
});
