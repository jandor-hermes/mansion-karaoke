## Summary

- [ ] What changed and why

## Monorepo Checklist

- [ ] Controller and player messages are defined only in `packages/playback-protocol`
- [ ] Shared package boundaries respected (no deep cross-app imports)
- [ ] If shared contracts changed, impacted app call sites were updated

## Verification

- [ ] `bun run test`
- [ ] `bun run typecheck`
- [ ] `bun run lint`
- [ ] `bun run build`
