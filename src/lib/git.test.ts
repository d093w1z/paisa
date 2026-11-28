import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { filterRepos, isValidHttpsRemoteURL, nextPollIntervalSeconds, shortHash } from "./git";

describe("git", () => {
  test("shortHash", () => {
    assert.equal(shortHash("d1973f516f5eb724614173e03a29df66fb72ea4c"), "d1973f5");
    assert.equal(shortHash("abc"), "abc");
  });

  test("isValidHttpsRemoteURL", () => {
    assert.equal(isValidHttpsRemoteURL("https://github.com/user/repo.git"), true);
    assert.equal(isValidHttpsRemoteURL("http://gitlab.example.com/user/repo.git"), true);
    assert.equal(isValidHttpsRemoteURL("git@github.com:user/repo.git"), false);
    assert.equal(isValidHttpsRemoteURL("ssh://git@github.com/user/repo.git"), false);
    assert.equal(isValidHttpsRemoteURL("not a url"), false);
    assert.equal(isValidHttpsRemoteURL(""), false);
  });

  test("nextPollIntervalSeconds", () => {
    assert.equal(nextPollIntervalSeconds(5, "pending"), 5);
    assert.equal(nextPollIntervalSeconds(5, "slow_down"), 10);
  });

  test("filterRepos", () => {
    const repos = [
      { name: "finance", full_name: "user/finance" },
      { name: "notes", full_name: "user/notes" }
    ];
    assert.deepEqual(filterRepos(repos, ""), repos);
    assert.deepEqual(filterRepos(repos, "fin"), [repos[0]]);
    assert.deepEqual(filterRepos(repos, "USER/NOTES"), [repos[1]]);
    assert.deepEqual(filterRepos(repos, "zzz"), []);
  });
});
