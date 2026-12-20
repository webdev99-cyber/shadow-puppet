# Shadow Puppet public-site proxy

Cloudflare Worker `shadow-puppet-app` that serves Shadow Puppet on the Puppet
Show domain at `https://port8080.dpdns.org/shadow-puppet/`.

- Routes: `port8080.dpdns.org/shadow-puppet` and
  `port8080.dpdns.org/shadow-puppet/*`
- Upstream: `https://shadow-puppet.onrender.com` (path preserved)
- The Render app runs with `BASE_PATH=/shadow-puppet`, so its links, service
  worker scope, Scramjet prefixes and Wisp endpoint are all under
  `/shadow-puppet/`.
- WebSocket upgrades (Wisp) are bridged with `WebSocketPair`.
- Idle Render instances are woken with short retries; navigations get a
  branded "waking up" page with auto-reload.

Deploy from this directory:

```sh
wrangler deploy
```
