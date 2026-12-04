# Magpie features

## I. World

### A. Travel `travel`

- `travel.road` Roads between towns
  - pin: a road joins two towns → test/route.test.ts › a road joins two towns
- `travel.sea` Sea routes
  - pin: a ship reaches a port → test/route.test.ts › a ship reaches a port
- `travel.census` Census of every route
  - pin `shard-1`: every route is counted → test/route.test.ts › census shard 1
  - pin `shard-2`: every route is counted → test/route.test.ts › census shard 2

### B. Page

- `page.render` Rendering the map
- `sound` Sound
