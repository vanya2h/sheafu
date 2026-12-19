import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import {
  expectLlmVisible,
  getSessionPhase,
  makeTextPdf,
  REAL_LLM_TIMEOUT,
  resetTestUserState,
  resetTopicSession,
  STUDY_TASK,
  waitForSessionPhase,
  withLlmFailureCheck,
} from "../support";

test.setTimeout(420_000);

test.beforeEach(async ({ request }) => {
  await resetTestUserState(request);
});

const topicBase = `/topic/${STUDY_TASK.curriculumId}/${STUDY_TASK.taskId}`;

const ASSESSMENT_ANSWER =
  "I use React hooks daily and understand reconciliation conceptually, but I am less confident about fiber priority lanes, transitions, and concurrent rendering trade-offs.";

const JOB_POSTING_HTML = `<!doctype html>
<html>
  <head><title>Senior Fullstack Engineer — Real LLM Smoke Fixture</title></head>
  <body>
    <h1>Senior Fullstack Engineer</h1>
    <p>We are hiring a senior fullstack engineer to build end-to-end web applications, APIs, and test tooling.</p>
    <p>Required skills: TypeScript, React, Node.js, PostgreSQL, API design, browser testing, and clear technical communication.</p>
    <p>You will own features from database schema through server rendering and client interaction, and collaborate with design and product teammates.</p>
    <p>Nice to have: experience with streaming APIs, observability, and CI automation for browser-based smoke suites.</p>
    <p>This role is based remotely and includes mentoring engineers and improving engineering quality across the stack.</p>
  </body>
</html>`;

function asRecord(value: unknown, label: string): Record<string, unknown> {
  expect(value, `${label} should be present`).toBeTruthy();
  expect(typeof value, `${label} should be an object`).toBe("object");
  return value as Record<string, unknown>;
}

function expectNonEmptyString(value: unknown, label: string): string {
  expect(typeof value, `${label} should be a string`).toBe("string");
  const text = value as string;
  expect(text.trim().length, `${label} should be non-empty`).toBeGreaterThan(0);
  return text;
}

test("CV upload extracts a structured profile via the real LLM", async ({ page, request }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/profile$/);

  const cv = makeTextPdf([
    "Smoke Test User",
    "Senior fullstack engineer with eight years of experience building web applications.",
    "Strongest in TypeScript, React, Node.js, PostgreSQL, and browser testing.",
    "Recent role: Senior Engineer at Smoke Labs, building internet products and test tooling.",
    "Skills: TypeScript, React, Node.js, SQL, API design, automated testing, technical writing.",
  ]);

  await page.locator('input[type="file"][accept="application/pdf"]').first().setInputFiles({
    name: "cv.pdf",
    mimeType: "application/pdf",
    buffer: cv,
  });

  await expectLlmVisible(page, page.getByRole("heading", { name: "Your Profile" }), "CV profile extraction");

  const profileResponse = await request.get("/api/profile");
  expect(profileResponse.status()).toBe(200);
  const profileData = asRecord(await profileResponse.json(), "profile response");
  const profile = asRecord(profileData.profile, "profile");
  const markdown = expectNonEmptyString(profile.markdown, "profile markdown");
  expect(markdown.trim().length, "profile markdown should contain meaningful content").toBeGreaterThan(40);
  expect(markdown, "profile should contain a Summary section").toMatch(/^##\s+Summary/m);
  expect(markdown, "profile should contain a Stack section").toMatch(/^##\s+Stack/m);
  await expect(page.getByText(/Summary/).first()).toBeVisible();
});

test("one study session streams structured assessment, gaps, study part, and one feedback", async ({
  page,
  request,
}) => {
  await resetTopicSession(request, STUDY_TASK.taskId);

  try {
    await page.goto(`${topicBase}/choice`);
    await expect(page.getByText("How do you want to start?")).toBeVisible();
    await page.getByRole("link", { name: /Quick assessment first/ }).click();
    await expect(page).toHaveURL(/\/assess$/);

    await expectLlmVisible(page, page.locator("textarea").first(), "assessment questions");
    const textareas = page.locator("textarea");
    const questionCount = await textareas.count();
    expect(questionCount, "expected at least one assessment question").toBeGreaterThan(0);
    const assessText = await page.locator("main").innerText();
    expect(assessText, "assessment questions should be rendered").toMatch(/\d+\.\s+\S/);

    for (let i = 0; i < questionCount; i++) {
      await textareas.nth(i).fill(`${ASSESSMENT_ANSWER} (focus area ${i + 1})`);
    }
    await page.getByRole("button", { name: "Submit answers", exact: true }).click();
    await expect(page).toHaveURL(/\/gaps$/);

    await expectLlmVisible(page, page.getByText("Here's what your assessment showed"), "gaps evaluation");
    await withLlmFailureCheck(page, "gaps persistence", () =>
      waitForSessionPhase(page, STUDY_TASK.taskId, "gaps-review", true, REAL_LLM_TIMEOUT),
    );
    const gapsPhase = asRecord(await getSessionPhase(request, STUDY_TASK.taskId, "gaps-review"), "gaps-review phase");
    expectNonEmptyString(gapsPhase.summary, "gaps summary");
    expect(Array.isArray(gapsPhase.gaps), "gaps should be an array").toBe(true);
    expectNonEmptyString(gapsPhase.context, "gaps context");

    await page.getByRole("button", { name: "Start studying", exact: true }).click();
    await expect(page).toHaveURL(/\/study$/);

    await withLlmFailureCheck(page, "study plan and part generation", () =>
      waitForSessionPhase(page, STUDY_TASK.taskId, "study", true, REAL_LLM_TIMEOUT),
    );
    const studyPhase = asRecord(await getSessionPhase(request, STUDY_TASK.taskId, "study"), "study phase");
    const material = asRecord(studyPhase.material, "study material");
    const studyPlan = asRecord(material.plan, "study plan");
    expect(Array.isArray(studyPlan.partPlans), "partPlans should be an array").toBe(true);
    const partPlans = studyPlan.partPlans as unknown[];
    expect(partPlans.length, "study plan should contain at least one part").toBeGreaterThan(0);
    const firstPlan = asRecord(partPlans[0], "first part plan");
    expectNonEmptyString(firstPlan.title, "part plan title");
    expectNonEmptyString(firstPlan.description, "part plan description");

    expect(Array.isArray(material.parts), "parts should be an array").toBe(true);
    const parts = material.parts as unknown[];
    const firstPart = asRecord(parts[0], "first study part");
    const studyText = expectNonEmptyString(firstPart.study, "streamed study content");
    expect(studyText.trim().length, "study content should be substantive").toBeGreaterThan(50);
    expect(Array.isArray(firstPart.handsOn), "handsOn should be an array").toBe(true);
    const handsOn = firstPart.handsOn as unknown[];
    expect(handsOn.length, "study part should contain at least one hands-on task").toBeGreaterThan(0);
    expectNonEmptyString(asRecord(handsOn[0], "first hands-on task").task, "hands-on task prompt");
    expectNonEmptyString(firstPart.writeUpPrompt, "write-up prompt");

    const practiceButton = page.getByRole("button", { name: "Practice", exact: true });
    await withLlmFailureCheck(page, "study material rendering", () =>
      expect(practiceButton).toBeEnabled({ timeout: REAL_LLM_TIMEOUT }),
    );
    await practiceButton.click();
    await expect(page).toHaveURL(/\/hands-on$/);

    const answerInputs = page.getByLabel("Text input");
    await expect(answerInputs.first()).toBeVisible();
    const taskCount = await answerInputs.count();
    expect(taskCount, "expected at least one hands-on task input").toBeGreaterThan(0);
    const handsOnAnswer =
      "I would mark the update as a transition so React keeps urgent input responsive, splits rendering into interruptible work on lower priority lanes, and commits only when the transition finishes.";
    for (let i = 0; i < taskCount; i++) {
      await answerInputs.nth(i).fill(`${handsOnAnswer} Task ${i + 1}.`);
    }
    await page.getByRole("button", { name: "Submit for feedback", exact: true }).click();
    await expect(page).toHaveURL(/\/feedback$/);

    await withLlmFailureCheck(page, "hands-on feedback generation", async () => {
      await expect(page.getByRole("button", { name: "Reflection", exact: true })).toBeEnabled({
        timeout: REAL_LLM_TIMEOUT,
      });
      await waitForSessionPhase(page, STUDY_TASK.taskId, "feedback", true, REAL_LLM_TIMEOUT);
    });
    const feedbackPhase = asRecord(await getSessionPhase(request, STUDY_TASK.taskId, "feedback"), "feedback phase");
    const feedback = expectNonEmptyString(feedbackPhase.feedback, "hands-on feedback");
    expect(feedback.trim().length, "feedback should contain meaningful content").toBeGreaterThan(30);
  } finally {
    await resetTopicSession(request, STUDY_TASK.taskId);
  }
});

test("curriculum outline generates a structured outline via the real LLM", async ({ page, request }) => {
  const fixture = createServer((_req, res) => {
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(JOB_POSTING_HTML);
  });
  await new Promise<void>((resolve) => {
    fixture.listen(0, "127.0.0.1", () => resolve());
  });
  const address = fixture.address() as AddressInfo;
  const jobUrl = `http://127.0.0.1:${address.port}/job-posting`;
  let draftId: string | undefined;

  try {
    await page.goto("/curriculum/new");
    await expect(page.getByText("Paste a job posting URL")).toBeVisible();
    await page.getByPlaceholder("Paste job URL here..").fill(jobUrl);
    const generateButton = page.getByRole("button", { name: /Generate program/ });
    await expect(generateButton).toBeEnabled();
    await generateButton.click();

    await expect(page).toHaveURL(/\/curriculum\/draft\/[^/]+\/outline$/, { timeout: 30_000 });
    draftId = page.url().match(/\/curriculum\/draft\/([^/]+)\/outline$/)?.[1];
    expect(draftId, `unexpected draft URL: ${page.url()}`).toBeTruthy();

    const startGenerating = page.getByRole("button", { name: /Start generating/ });
    await withLlmFailureCheck(page, "curriculum outline generation", () =>
      expect(startGenerating).toBeEnabled({ timeout: REAL_LLM_TIMEOUT }),
    );

    const phaseCards = page.getByRole("checkbox");
    expect(await phaseCards.count(), "expected at least one generated outline phase").toBeGreaterThan(0);
    const headingText = await page.locator("main h2").first().innerText();
    expect(headingText.trim().length, "outline heading should be non-empty").toBeGreaterThan(0);
    expect(headingText, "outline heading should not still be loading").not.toContain("Generating outline");
  } finally {
    if (draftId) await request.delete(`/api/curriculums/${draftId}`).catch(() => {});
    await new Promise<void>((resolve) => {
      fixture.close(() => resolve());
    });
  }
});
