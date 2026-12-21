"""Completion checks for whole-paper questions in a document conversation."""

import re


REVIEW_REQUEST = re.compile(
    r'研究思路|研究脉络|论文精读|精读(?:这篇|本文|论文)|通读|'
    r'(?:梳理|总结|概括|解读|概述).{0,8}(?:整篇|全文|本文|(?:这|该)篇?论文)(?:[。？！?！\s]*$)|'
    r'\b(?:summarize|review|walk me through)\s+(?:this|the|whole|entire)\s+(?:paper|article)\b', re.I,
)
NARROW_REQUEST = re.compile(
    r'(?:只|仅)(?:要|需|回答|分析|介绍|讲)(?:一下|本文的|这篇论文的)?(?:摘要|方法|实验|结论|局限)|'
    r'(?:不要|不必|不用|无需)(?:分节|分点|列标题)|(?:用|写成)一段话|'
    r'\bonly\s+(?:explain|cover|summarize)\s+(?:the\s+)?(?:abstract|methods?|experiments?|results|limitations?)\b|'
    r'\b(?:in one paragraph|without headings)\b', re.I,
)
PROGRESS_ONLY = re.compile(
    r'^(?:我(?:会|将|先|已(?:经)?读完)|下面(?:按|将)|接下来(?:我|将|按)|'
    r'I (?:will|have finished reading)|Next[, :]?)', re.I,
)
REVIEW_GUIDANCE = (
    '这是整篇论文梳理。优先定位摘要、方法、实验和结论等互补片段，已有 [S] 的片段无需重读。'
    '按页用 read_document 查看缺少的部分，仅对需要引用的代表片段调用 read_local。'
    '信息足够就提交正文。可围绕研究问题、方法、实验、结论和局限组织，按问题和技能选择标题。'
    '用实质内容解释研究思路，并用已读原文支持关键结论。未核实的部分说明实际缺口。'
    '直接交付梳理，不写行动预告或仅给目录。'
)


def review_requested(question):
    return bool(REVIEW_REQUEST.search(question) and not NARROW_REQUEST.search(question))


def review_issues(body, read_original):
    """Check for usable prose and a local read, independent of heading or citation style."""
    fragments = []
    for line in body.splitlines():
        if re.match(r'^\s*#{1,6}\s', line):
            continue
        for part in re.split(r'(?<=[。！？!?])', line):
            text = re.sub(r'^\s*(?:[-*]+|\d+[.、)])?\s*', '', part)
            if not PROGRESS_ONLY.match(text):
                fragments.append(re.sub(r'\[[SW]\d+\]', '', text))
    lengths = [len(re.findall(r'[^\W_]', text)) for text in fragments]
    substantial = [length for length in lengths if length >= 12]
    issues = []
    if len(substantial) < 2 and sum(lengths) < 100:
        issues.append('请提交实际的论文梳理正文，避免只给导语或行动计划')
    if not read_original:
        issues.append('先调用工具读到本文或所选文献的原文片段，再依据原文作答')
    return issues
