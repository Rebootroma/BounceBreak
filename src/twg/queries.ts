// Curated TWG queries. Field names taken from the object-type docs (Dec 2026).
// Company prefix "cvn" (>= 3). Each operation name is >= 4 chars after the underscore.

export const SPACE_WORK_ITEMS = `
query cvn_spaceItems($spaceAri: ID!) {
  jiraSpaceWorkItems(spaceAri: $spaceAri, first: 25) {
    edges {
      node {
        ... on JiraWorkItem {
          id
          key
          summary
          webUrl
          issueType { name }
          status {
            name
            statusCategory { key name }
          }
        }
      }
    }
  }
}
`;

export const LINKED_PULL_REQUESTS = `
query cvn_linkedPrs($id: ID!) {
  jiraWorkItemLinkedExternalPullRequests(id: $id, first: 25) {
    edges {
      node {
        ... on ExternalPullRequest {
          id
          title
          displayName
          displayId
          url
          status
        }
      }
    }
  }
}
`;

// No curated issue → Confluence page field in the Dec 2026 catalog.
// Decision drift uses Jira remote links + Confluence REST until a persisted Cypher
// query is registered for:
// MATCH (item:JiraWorkItem {ari: $id})-[:content_entity_links_entity]->(page:ConfluencePage)
// then customQuery(queryKey, queryParams).
