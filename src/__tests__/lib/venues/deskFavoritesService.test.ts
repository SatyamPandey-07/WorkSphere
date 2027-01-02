import { DeskFavoritesService } from "@/lib/venues/deskFavoritesService";

// The store is shared by every instance, so each test uses its own user.
describe("DeskFavoritesService desk price", () => {
  const service = new DeskFavoritesService();
  const desk = {
    venueId: "venue-price",
    venueName: "Free Hub",
    deskId: "desk-1",
    deskLabel: "A1",
  };

  const save = {
    toggleFavorite: (userId: string, price?: number) =>
      service.toggleFavorite(userId, { ...desk, price }).favorite,
    setFreeAlert: (userId: string, price?: number) =>
      service.setFreeAlert(userId, desk.venueId, desk.deskId, true, undefined, {
        price,
      }),
  };

  describe.each(["toggleFavorite", "setFreeAlert"] as const)("%s", (method) => {
    it("keeps a free desk at 0", () => {
      expect(save[method](`free-${method}`, 0)?.price).toBe(0);
    });

    it("keeps a given price", () => {
      expect(save[method](`paid-${method}`, 22)?.price).toBe(22);
    });

    it("uses 15 when the price is missing", () => {
      expect(save[method](`none-${method}`)?.price).toBe(15);
    });

    // An absent price can arrive as null in a JSON request body.
    it("uses 15 when the price is null", () => {
      const price = null as unknown as number;
      expect(save[method](`null-${method}`, price)?.price).toBe(15);
    });
  });
});
