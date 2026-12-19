---
version: 1
---
Below is the cleaned HTML of the careers page of $company ($url).

List every job posting the page shows. For each one give:
- title: the job title exactly as written
- url: the link to the posting, absolute or as it appears in the href (null if there is none)
- location: the location as written ("" if not shown)

Only list real postings. Skip navigation links, department filters, "talent community" or
"general application" entries and anything that is not a single job. If the page shows no postings,
return an empty list.

<page>
$html
</page>
