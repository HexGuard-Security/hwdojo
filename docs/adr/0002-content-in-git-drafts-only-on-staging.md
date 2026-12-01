# Content lives in git, and Drafts exist only on staging

All content (Paths, Modules, Lessons, Checkpoints, Lab prose, media) is written as files in the git repo, which is its source of truth. Publishing is an ordinary release: a merge deploys to staging, and promoting that release to production publishes it. Production builds contain only Published content; Drafts exist only on staging, where Reviewers and Admins preview them. We chose this over an in-platform CMS (a large build before launch, and agents can't author through it as easily) and over v1's model of pushing Drafts into the production database behind a Reviewer check (one wrong access check leaks unreleased material, and it needed its own content-sync script beside the deploy).

## Consequences

- There's no content editor in the admin tooling. Admins can see content state but not edit content.
- Every content change, even a typo fix, is a release, so releases have to be cheap and quick to promote.
- Review is a preview, not an approval step in the platform. Approval is the git merge.
- The build has to separate server-only fields (Checkpoint answers, anything Flag-related) from client output and fail if one leaks. It also has to fail on structurally broken content.
