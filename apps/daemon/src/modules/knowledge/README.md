# Knowledge

Owns wiki collections, drafts, published page revisions, archival and bounded
retrieval. Pages are reference data and never confer instruction or execution
authority. Canonical state uses the injected persistence lifecycle. Indexes and
links are derived from immutable Markdown revisions; snapshots omit bodies.

The control plane authorizes project access before commands and agent reads.
This module additionally restricts agent reads to selected, active collections
in the session project. No customer terminology or workflow policy belongs here.

Collection navigation metadata (description, starting-page IDs, page order) is
updated with `updateKnowledgeCollection` and an expected revision. References must
belong to the collection; starting pages must be published and active. Missing
metadata on existing records is valid. Navigation order affects operator listing,
not retrieval ranking or profile entry selection. Unlisted pages follow in title
order. Draft and archived pages remain excluded from reader listings.

Pages form a tree inside their collection through `parentId`. A new page may name
a parent instead of a collection, or neither: it then goes to the project's first
active collection, and a project without one gets a "Wiki" collection. Moving a
page (`moveKnowledgePage`) takes its subpages along; leaving a collection removes
the moved pages from that collection's starting pages and page order.
