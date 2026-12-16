import { describe, expect, test } from "bun:test"
import {
  ADD,
  NEVER,
  NOT_NOW,
  REVIEW_INSTALL_URL,
  finishedReview,
  hasGitHubRemote,
  offerForm,
  openedPullRequest,
} from "../src/plugin/atlara-code-review-offer"
import PROMPT_REVIEW from "../src/plugin/command/review.txt"

const reviewPrompt = PROMPT_REVIEW.replace("$ARGUMENTS", "42")

describe("finishedReview", () => {
  test("a /review whose turn finished", () => {
    expect(
      finishedReview([
        { type: "user", text: reviewPrompt },
        { type: "assistant", text: "No issues found." },
      ]),
    ).toBe(true)
  })

  test("a /review still waiting for its reply does not count", () => {
    expect(finishedReview([{ type: "user", text: reviewPrompt }])).toBe(false)
  })

  test("an ordinary message that mentions reviewing does not count", () => {
    expect(
      finishedReview([
        { type: "user", text: "Can you review my changes?" },
        { type: "assistant", text: "Sure." },
      ]),
    ).toBe(false)
  })

  test("only the latest turn counts", () => {
    expect(
      finishedReview([
        { type: "user", text: reviewPrompt },
        { type: "assistant", text: "Two issues." },
        { type: "user", text: "Fix the first one." },
        { type: "assistant", text: "Done." },
      ]),
    ).toBe(false)
  })
})

describe("openedPullRequest", () => {
  const url = "https://github.com/acme/widgets/pull/17\n"

  test("gh pr create that printed the new pull request", () => {
    expect(openedPullRequest('gh pr create --title "Fix" --body "x"', 0, url)).toBe(true)
    expect(openedPullRequest("git push -u origin fix && gh pr create --fill", undefined, url)).toBe(true)
  })

  test("a failed or unrelated command does not count", () => {
    expect(openedPullRequest("gh pr create --fill", 1, url)).toBe(false)
    expect(openedPullRequest("gh pr view 17", 0, url)).toBe(false)
    expect(openedPullRequest("gh pr create --fill", 0, "a pull request already exists")).toBe(false)
  })
})

describe("hasGitHubRemote", () => {
  test("https and ssh GitHub remotes", () => {
    expect(hasGitHubRemote('[remote "origin"]\n\turl = https://github.com/acme/widgets.git\n')).toBe(true)
    expect(hasGitHubRemote('[remote "origin"]\n\turl = git@github.com:acme/widgets.git\n')).toBe(true)
  })

  test("other hosts and no remote", () => {
    expect(hasGitHubRemote('[remote "origin"]\n\turl = https://gitlab.com/acme/widgets.git\n')).toBe(false)
    expect(hasGitHubRemote("[core]\n\tbare = false\n")).toBe(false)
  })
})

describe("offerForm", () => {
  test("offers to add the app, not now, or never", () => {
    const form = offerForm("review")
    expect(form.choices.map((choice) => choice.label)).toEqual([ADD, NOT_NOW, NEVER])
    expect(form.choices[0]?.url).toBe(REVIEW_INSTALL_URL)
    expect(form.description).toContain("Free on public repos")
  })

  test("the pull-request offer speaks about that pull request", () => {
    expect(offerForm("pull-request").description).toContain("this pull request")
  })
})
