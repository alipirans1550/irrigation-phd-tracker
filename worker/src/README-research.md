# Researcher lookup

The Worker exposes `GET /api/researchers?url=...` for positions visible to the caller.
It searches Crossref for publications matching the position title and institution,
then returns up to five authors with matching recorded affiliations. ORCID and DOI
links are included when available. These are potential contacts, and supervision
must be confirmed on the original listing. Successful lookups are cached in D1 for
seven days, and empty results for one day. Requests are rate-limited.
