import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  from: vi.fn(),
  delete: vi.fn(),
  eq: vi.fn(),
  select: vi.fn(),
  storageFrom: vi.fn(),
  remove: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: { getUser: mocks.getUser },
    from: mocks.from,
    storage: { from: mocks.storageFrom },
  },
}));

import { resetTradingAccount } from "./trades-api";

describe("Account reset", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getUser.mockResolvedValue({ data: { user: { id: "own-user" } } });
    const chain = { delete: mocks.delete, eq: mocks.eq, select: mocks.select };
    mocks.from.mockReturnValue(chain);
    mocks.delete.mockReturnValue(chain);
    mocks.eq.mockReturnValue(chain);
    mocks.select.mockResolvedValue({ data: [], error: null });
    mocks.storageFrom.mockReturnValue({ remove: mocks.remove });
    mocks.remove.mockResolvedValue({ error: null });
  });

  it("requires explicit RESET confirmation before any deletion", async () => {
    await expect(resetTradingAccount("all", "reset")).rejects.toThrow("Type RESET");
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("limits demo reset to the signed-in user's demo trades and leaves the profile unchanged", async () => {
    await resetTradingAccount("demo", "RESET");
    expect(mocks.eq.mock.calls).toEqual([
      ["user_id", "own-user"],
      ["mode", "demo"],
    ]);
    expect(mocks.from.mock.calls).toEqual([["trades"]]);
  });

  it("clears both modes only for the signed-in user when all is selected", async () => {
    await resetTradingAccount("all", "RESET");
    expect(mocks.eq.mock.calls).toEqual([["user_id", "own-user"]]);
  });

  it("rejects signed-out resets without deleting anything", async () => {
    mocks.getUser.mockResolvedValue({ data: { user: null } });
    await expect(resetTradingAccount("all", "RESET")).rejects.toThrow("sign in");
    expect(mocks.delete).not.toHaveBeenCalled();
  });

  it("removes only deleted trade screenshots inside the user's folder", async () => {
    mocks.select.mockResolvedValue({
      data: [{ screenshots: ["own-user/one.jpg", "other-user/two.jpg"] }],
      error: null,
    });
    await resetTradingAccount("all", "RESET");
    expect(mocks.remove).toHaveBeenCalledWith(["own-user/one.jpg"]);
  });

  it("reports deletion errors instead of reporting a successful reset", async () => {
    mocks.select.mockResolvedValue({ data: null, error: new Error("Deletion failed") });
    await expect(resetTradingAccount("all", "RESET")).rejects.toThrow("Deletion failed");
    expect(mocks.remove).not.toHaveBeenCalled();
  });
});
