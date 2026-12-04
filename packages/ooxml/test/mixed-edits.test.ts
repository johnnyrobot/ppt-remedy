import { describe, expect, it } from 'vitest';
import type { ApprovedPatch, LinkRecord, ObjectRecord } from '@ppt-remedy/contracts';
import { exportPackage, scanPackage, type ScanSession } from '../src/index.ts';
import { editText, fixture, mutate } from './helpers.ts';

// Issue #4: a description read-back must not use the picture's original element index
// when an earlier link edit on the same slide removed elements.

const PIC =
  '<p:pic><p:nvPicPr><p:cNvPr id="6" name="Picture 5"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr>' +
  '<p:blipFill><a:blip r:embed="rId9"/><a:stretch><a:fillRect/></a:stretch></p:blipFill>' +
  '<p:spPr><a:xfrm><a:off x="457200" y="3657600"/><a:ext cx="3657600" cy="2286000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>';

/** basic.pptx with a picture placed on slide 7 after all the link text boxes. */
function deckWithPictureAfterLinks(split = false): Uint8Array {
  return mutate(fixture('basic.pptx'), (f) => {
    editText(f, 'ppt/slides/slide7.xml', (x) => {
      let y = x.replace('</p:spTree>', `${PIC}</p:spTree>`);
      if (split) {
        const run = '<a:r><a:rPr><a:hlinkClick r:id="rId2"/></a:rPr><a:t>click here</a:t></a:r>';
        if (!y.includes(run)) throw new Error('fixture changed');
        y = y.replace(run, run.replace('click here', 'click ') + run.replace('click here', 'here'));
      }
      return y;
    });
    editText(f, 'ppt/slides/_rels/slide7.xml.rels', (x) =>
      x.replace(
        '</Relationships>',
        '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>',
      ),
    );
  });
}

function base(session: ScanSession, obj: ObjectRecord, id: string) {
  const slide = session.manifest.slides.find((s) => s.key === obj.slideKey)!;
  return {
    id,
    sourceSha256: session.manifest.sourceSha256,
    slideKey: slide.key,
    objectKey: obj.key,
    part: slide.part,
    shapeId: obj.shapeId,
    expectedOriginalPartSha256: session.partSha256.get(slide.part)!,
    approvedAt: '2026-09-25T00:00:00.000Z',
  };
}

function linkPatch(session: ScanSession, obj: ObjectRecord, link: LinkRecord, text: string): ApprovedPatch {
  return {
    ...base(session, obj, `l-${link.key}`),
    targetKey: link.key!,
    operation: {
      kind: 'set_link_text',
      relationshipId: link.relationshipId,
      paragraphIndex: link.paragraphIndex!,
      runIndex: link.runIndex!,
      runCount: link.runCount!,
      expectedText: link.text,
      text,
      ...(link.label ? { label: { runIndex: link.label.runIndex, runCount: link.label.runCount, expectedText: link.label.text } } : {}),
    },
    origin: 'ai_suggestion',
    featureVersion: 'LINK-01',
  } as ApprovedPatch;
}

function descrPatch(session: ScanSession, obj: ObjectRecord, value: string): ApprovedPatch {
  return {
    ...base(session, obj, `d-${obj.key}`),
    targetKey: obj.key,
    operation: { kind: 'set_description', value },
    origin: 'ai_suggestion',
    featureVersion: 'ALT-01',
  } as ApprovedPatch;
}

const slide7 = (s: ScanSession) => s.manifest.slides[6]!.objects;
const linksOn = (s: ScanSession) => slide7(s).flatMap((o) => (o.links ?? []).map((l) => ({ obj: o, link: l })));

describe('description and link edits on the same slide (issue #4)', () => {
  it('control: each edit exports on its own', async () => {
    const s = await scanPackage(deckWithPictureAfterLinks(), { sourceName: 'b' });
    const pic = slide7(s).find((o) => o.kind === 'picture')!;
    const raw = linksOn(s)[1]!;
    const r1 = await exportPackage(s, [descrPatch(s, pic, 'A bar chart of library visits')]);
    expect(r1.ok ? 'ok' : r1.error.code).toBe('ok');
    const r2 = await exportPackage(s, [linkPatch(s, raw.obj, raw.link, 'Library')]);
    expect(r2.ok ? 'ok' : r2.error.code).toBe('ok');
  });

  it('exports a "Label - address" fold together with a later picture description', async () => {
    const s = await scanPackage(deckWithPictureAfterLinks(), { sourceName: 'b' });
    const pic = slide7(s).find((o) => o.kind === 'picture')!;
    expect(pic.support).toBe('editable');
    const raw = linksOn(s)[1]!;
    expect(raw.link.label).toBeDefined();
    const res = await exportPackage(s, [linkPatch(s, raw.obj, raw.link, 'Library'), descrPatch(s, pic, 'A bar chart of library visits')]);
    expect(res.ok ? 'ok' : `${res.error.code}: ${res.error.message}`).toBe('ok');
    if (!res.ok) return;
    const outPic = res.rescan.slides[6]!.objects.find((o) => o.kind === 'picture')!;
    expect(outPic.descr).toBe('A bar chart of library visits');
  });

  it('exports a merged multi-run link together with a later picture description', async () => {
    const s = await scanPackage(deckWithPictureAfterLinks(true), { sourceName: 'b' });
    const pic = slide7(s).find((o) => o.kind === 'picture')!;
    const generic = linksOn(s)[0]!;
    expect(generic.link.runCount).toBe(2);
    const res = await exportPackage(s, [linkPatch(s, generic.obj, generic.link, 'the course syllabus'), descrPatch(s, pic, 'A bar chart of library visits')]);
    expect(res.ok ? 'ok' : `${res.error.code}: ${res.error.message}`).toBe('ok');
  });
});
