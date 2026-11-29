type BrandOwner = { ownerId: string; brandId: string };

export function brandOwnerPredicate(scopes: readonly BrandOwner[], alias?: "e") {
  const brandIdsByOwner = new Map<string, string[]>();
  for (const { ownerId, brandId } of scopes) {
    const ids = brandIdsByOwner.get(ownerId) ?? [];
    ids.push(brandId);
    brandIdsByOwner.set(ownerId, ids);
  }

  const ownerColumn = alias ? `${alias}.owner_id` : "owner_id";
  const brandColumn = alias ? `${alias}.brand_id` : "brand_id";
  const groups = [...brandIdsByOwner];
  return {
    sql: groups.map(([, ids]) => {
      const brandMatch = ids.length === 1 ? "= ?" : `IN (${ids.map(() => "?").join(", ")})`;
      return `(${ownerColumn} = ? AND ${brandColumn} ${brandMatch})`;
    }).join(" OR "),
    values: groups.flatMap(([ownerId, ids]) => [ownerId, ...ids]),
  };
}
