# PUBMAXX

PUBMAXX helps you get your mates together for a pint.
[Compare pint prices on the map](https://pubmaxxing.com/map) across the UK and Ireland.
Pick one pub or [plan a crawl](https://pubmaxxing.com/plan) and see the cost per person.

Send one link to the group chat. Friends can see where and when to meet, get directions and say if they're coming.
You can host or reply without an account.

[Try a four-pub crawl in Clapham, London](https://pubmaxxing.com/plan?query=Four%20pubs%20in%20Clapham). You can change the stops before you share it.

<p align="center">
  <a href="https://github.com/user-attachments/assets/646e8dcb-39df-4e20-a218-4d10b5cfde62"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://github.com/user-attachments/assets/6355dffb-341f-4caf-afd3-959d8245184a">
    <img src="https://github.com/user-attachments/assets/646e8dcb-39df-4e20-a218-4d10b5cfde62" width="32%" alt="Pint prices around Clapham Common, with The Belle Vue and Feeley's in the list">
  </picture></a>
  <a href="https://github.com/user-attachments/assets/d6fe726d-8db7-4b14-b0f1-34a984ae38a2"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://github.com/user-attachments/assets/adab023d-621a-4f82-b38f-cf732349ce2a">
    <img src="https://github.com/user-attachments/assets/d6fe726d-8db7-4b14-b0f1-34a984ae38a2" width="32%" alt="The four stops from The Alexandra to the Prince of Wales cost £25.80 per person for a pint in each">
  </picture></a>
  <a href="https://github.com/user-attachments/assets/adcc3f02-bad5-44c2-b870-a986fe1adaf4"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://github.com/user-attachments/assets/dc753605-9b94-4ac2-8d0c-ca63f4956bf3">
    <img src="https://github.com/user-attachments/assets/adcc3f02-bad5-44c2-b870-a986fe1adaf4" width="32%" alt="The invitation shows The Alexandra at 6:30 pm, directions, three Going replies and one Maybe">
  </picture></a>
</p>

## Quick start

Use [a supported Node.js version](package.json), such as 24.15.0. You can run the app without API keys.

```sh
npm ci
npm run deps:install-scripts
npm run dev
```

Open [the local map](http://localhost:3000/map) or [the planner](http://localhost:3000/plan).
Without Supabase, restarting the server clears local reports.
See [local development](docs/DEVELOPMENT.md) for accounts, tests and [phone performance](docs/DEVELOPMENT.md#phone-performance).

## Features

[Map and prices](docs/guide/map.md) · [Plans and invitations](docs/guide/plans.md) · [Friends and groups](docs/guide/social.md) · [Pub Pal](docs/guide/pub-pal.md)

<details>
<summary>Jump to a topic</summary>

- Map and prices · <a id="venue-sheet-actions" href="docs/guide/map.md#venue-sheet-actions">Pub controls</a> · <a id="venue-page" href="docs/guide/map.md#venue-page">Pub pages</a> · <a id="pub-price-reads" href="docs/guide/map.md#pub-price-reads">Pint prices</a> · <a id="historic-meetup" href="docs/guide/map.md#historic-meetup">Historic pubs</a>
- Plans · <a id="fair-pint-to-a-plan" href="docs/guide/map.md#fair-pint-to-a-plan">Set a pint budget</a> · <a id="plan-sign-in" href="docs/guide/plans.md#plan-sign-in">Guest access</a> · <a id="group-night-shortlist" href="docs/guide/plans.md#group-night-shortlist">Vote on pubs</a> · <a id="one-pub-nights" href="docs/guide/social.md#one-pub-nights">Join a group</a>
- Social · <a id="handle-setup" href="docs/guide/social.md#handle-setup">Account setup</a> · <a id="post-visit-ranking" href="docs/guide/social.md#post-visit-ranking">Rank a pub</a> · <a id="social-stories" href="docs/guide/social.md#social-stories">Stories</a> · <a id="social-video-posts" href="docs/guide/social.md#social-video-posts">Videos</a>
- Pub Pal · <a id="pub-pal-new-picks" href="docs/guide/pub-pal.md#pub-pal-new-picks">New suggestions</a> · <a id="pub-pal-map-chip" href="docs/guide/pub-pal.md#pub-pal-map-chip">Voice on the map</a> · <a id="pub-pal-age-requirements" href="docs/guide/pub-pal.md#pub-pal-age-requirements">Account requirements</a>
- Development · <a id="stack" href="docs/DEVELOPMENT.md#stack">Stack</a> · <a id="venue-detail-index" href="docs/DEVELOPMENT.md#venue-detail-index">Venue index</a> · [Commands](docs/DEVELOPMENT.md#checks)

</details>

## Contributing

Read the [contribution guide](CONTRIBUTING.md) and [project rules for coding agents](AGENTS.md).
Run `npm run verify:no-mistakes:changed` before you push.

[Product direction](docs/factory/vision.md) · [Design principles](PRODUCT.md#design-principles) · [Price data](data/README.md)

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) under the Open Database Licence (ODbL) 1.0.
