# Web search for night research

Optional and not installed. With it, a research topic needs no links: core searches your own
[SearXNG](https://github.com/searxng/searxng), keeps only results on
`SUNNY_OS_RESEARCH_ALLOWLIST`, and reads at most two pages a topic.

**The topic text goes to the public search engines SearXNG uses.** Do not queue a topic you would
not type into one.

## Install on TrueNAS

1. Make a folder for it, for example `/mnt/tank/searxng`, holding `settings.yml`:

   ```yaml
   use_default_settings: true
   server:
     secret_key: "put a long random value here"
   search:
     formats:
       - html
       - json
   ```

2. Apps, Discover Apps, Custom App, Install via YAML. Name it `sunny-search`.

   ```yaml
   services:
     searxng:
       image: searxng/searxng:latest
       restart: unless-stopped
       ports:
         - "100.123.58.119:8888:8080"
       volumes:
         - /mnt/tank/searxng:/etc/searxng
       security_opt:
         - no-new-privileges:true
   ```

   Keep the address in front of the port: SearXNG asks for no password.

3. Where core runs:

   ```sh
   SUNNY_OS_SEARCH_URL=http://caliop-truenas.wahoo-sidewinder.ts.net:8888
   SUNNY_OS_RESEARCH_ALLOWLIST=en.wikipedia.org
   ```

Settings, Integrations shows **Web search**. A search that answers 403 means `json` is missing from
`search.formats`.
