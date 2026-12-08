import { ThinkingLevel, Type } from '@google/genai';
import { geminiAi, withRetry } from '../server/geminiClient';
import { QualityCheckResult, StoryBible, StructuredScene } from '../types/story';

const QA_PASS_THRESHOLD = 80;

/**
 * Multimodal Visual Quality Control Judge (powered by free-tier gemini-4-hydrogen).
 * Scores generated images on the exact 100-point rubric:
 * - narrativeMatch: /30
 * - characterConsistency: /20
 * - settingMatch: /15
 * - objectsMatch: /15
 * - actionMatch: /10
 * - styleConsistency: /10
 * If totalScore < 80, returns concrete issues and a targeted correctivePrompt.
 */
export async function evaluateSceneImageQuality(params: {
  imageBuffer: Buffer;
  mimeType: string;
  scene: StructuredScene;
  bible: StoryBible;
  attempt: number;
}): Promise<QualityCheckResult> {
  const { imageBuffer, mimeType, scene, bible, attempt } = params;

  const activeChars = bible.characters.filter((c) => scene.characters.includes(c.characterId));
  const activeLoc = bible.locations.find((l) => l.locationId === scene.locationId);

  const rubricPrompt = `You are a strict film continuity supervisor inspecting a generated scene image against its storyboard specification.

EXPECTED SCENE:
- Scene #${scene.sceneNumber}
- Narration: "${scene.narrationEn}"
- Visual description: "${scene.visualDescription}"
- Required elements: ${JSON.stringify(scene.requiredElements)}
- Forbidden elements: ${JSON.stringify(scene.forbiddenElements)}
- Expected objects: ${JSON.stringify(scene.objects)}
- Expected mood & lighting: ${scene.mood} / ${scene.lighting}
- Target visual style: ${bible.visualStyle}

EXPECTED CHARACTERS:
${JSON.stringify(activeChars, null, 2)}

EXPECTED LOCATION:
${JSON.stringify(activeLoc || {}, null, 2)}

Score this image honestly and strictly (do NOT inflate scores if elements are missing or off-topic):
- narrativeMatch: integer 0..30 (does the image clearly depict the exact story beat?)
- characterConsistency: integer 0..20 (do characters match face/hair/wardrobe/age?)
- settingMatch: integer 0..15 (does the location/era/architecture match?)
- objectsMatch: integer 0..15 (are required key objects visible and accurate?)
- actionMatch: integer 0..10 (does the pose/action match?)
- styleConsistency: integer 0..10 (does the rendering style match ${bible.visualStyle} with no text/watermarks?)

If the sum is below ${QA_PASS_THRESHOLD}, write a concise "correctivePrompt" in English that fixes the exact missing or mismatched details while preserving the Visual Bible.`;

  const response = await withRetry(() =>
    geminiAi.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: imageBuffer.toString('base64'),
            },
          },
          { text: rubricPrompt },
        ],
      },
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            narrativeMatch: { type: Type.INTEGER },
            characterConsistency: { type: Type.INTEGER },
            settingMatch: { type: Type.INTEGER },
            objectsMatch: { type: Type.INTEGER },
            actionMatch: { type: Type.INTEGER },
            styleConsistency: { type: Type.INTEGER },
            issues: { type: Type.ARRAY, items: { type: Type.STRING } },
            correctivePrompt: { type: Type.STRING },
          },
          required: [
            'narrativeMatch',
            'characterConsistency',
            'settingMatch',
            'objectsMatch',
            'actionMatch',
            'styleConsistency',
            'issues',
          ],
        },
      },
    }),
  );

  const parsed = JSON.parse((response.text ?? '{}').trim());
  const clamp = (val: unknown, max: number) => Math.max(0, Math.min(max, Math.round(Number(val) || 0)));

  const scores = {
    narrativeMatch: clamp(parsed.narrativeMatch, 30),
    characterConsistency: clamp(parsed.characterConsistency, 20),
    settingMatch: clamp(parsed.settingMatch, 15),
    objectsMatch: clamp(parsed.objectsMatch, 15),
    actionMatch: clamp(parsed.actionMatch, 10),
    styleConsistency: clamp(parsed.styleConsistency, 10),
    totalScore: 0,
  };
  scores.totalScore =
    scores.narrativeMatch +
    scores.characterConsistency +
    scores.settingMatch +
    scores.objectsMatch +
    scores.actionMatch +
    scores.styleConsistency;

  const passed = scores.totalScore >= QA_PASS_THRESHOLD;
  return {
    passed,
    threshold: QA_PASS_THRESHOLD,
    scores,
    issues: Array.isArray(parsed.issues) ? parsed.issues.map(String) : [],
    correctivePrompt: !passed && parsed.correctivePrompt ? String(parsed.correctivePrompt) : undefined,
    attempts: attempt,
    checkedAt: Date.now(),
    needsManualReview: !passed && attempt >= 3,
  };
}
