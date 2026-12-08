# Ophthalmic Pulse automation

The scheduled GitHub Pages deployment refreshes the research papers, congress listings and community feed.

## Optional LinkedIn organization feed

Without credentials, the portal uses safe LinkedIn community-page and live topic links. It does not scrape LinkedIn.

To retrieve recent posts through LinkedIn's official API, add these GitHub repository secrets:

- `LINKEDIN_ACCESS_TOKEN`: token from an approved LinkedIn application with `r_organization_social` access.
- `LINKEDIN_ORGANIZATION_URNS`: comma-separated organizations that the authenticated member is authorized to administer, for example `urn:li:organization:12345,urn:li:organization:67890`.
- `LINKEDIN_VERSION` (optional): six-digit API version such as `202608`.

LinkedIn only permits organization post retrieval for approved applications and authorized page roles. Personal profiles and credentials are never collected by this project.

## Institutional article access

The article portal checks trusted open-access locations first. Paid content opens through the user's own EKB, OpenAthens, or publisher session. It never proxies credentials, fabricates entitlement, or bypasses a paywall.
