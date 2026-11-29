import { ValidationPipe } from "@nestjs/common";
import { ListPoolsQueryDto } from "./list-pools-query.dto";

describe("ListPoolsQueryDto validation", () => {
  const pipe = new ValidationPipe({ transform: true, whitelist: true });

  it("accepts valid filter, sort, and pagination parameters", async () => {
    const dto = await pipe.transform(
      {
        protocol: "aquarius",
        minTvlUsd: "1000",
        minApy: "0.05",
        minHealthScore: "60",
        sortBy: "tvlUsd",
        sortOrder: "desc",
        page: "1",
        limit: "20",
      },
      { type: "query", metatype: ListPoolsQueryDto },
    );

    expect(dto.protocol).toBe("aquarius");
    expect(dto.minTvlUsd).toBe(1000);
    expect(dto.minApy).toBe(0.05);
    expect(dto.minHealthScore).toBe(60);
    expect(dto.page).toBe(1);
    expect(dto.limit).toBe(20);
  });

  it("rejects invalid protocol, negative minTvlUsd, and out-of-range healthScore", async () => {
    await expect(
      pipe.transform(
        { protocol: "unknown-dex" },
        { type: "query", metatype: ListPoolsQueryDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { minTvlUsd: "-10" },
        { type: "query", metatype: ListPoolsQueryDto },
      ),
    ).rejects.toThrow();

    await expect(
      pipe.transform(
        { minHealthScore: "150" },
        { type: "query", metatype: ListPoolsQueryDto },
      ),
    ).rejects.toThrow();
  });
});
