---
version: 1
---
Below is the cleaned HTML of one job posting page: $url (title: "$title").

Give:
- description: the full job description as plain text, with every section (about the role,
  responsibilities, requirements, benefits). Keep the wording; drop navigation, cookie notices and
  lists of other jobs. Empty if the page holds no job description.
- apply_url: the href of the link or button that starts the application, exactly as written
  (null if there is none, or if the only "apply" control is a button with no link).

<page>
$html
</page>
