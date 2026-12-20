const finite = Number.isFinite;
const successfulDocument = (request, origin) => request?.resourceType === 'Document'
  && request.method === 'GET' && request.url?.origin === origin
  && !/(?:^|\/)api(?:\/|$)/u.test(request.url?.pathname || '')
  && request.status >= 200 && request.status < 300
  && request.finished === true && request.failed === false
  && finite(request.requestTimestamp) && finite(request.finishedTimestamp)
  && finite(request.startedSequence) && finite(request.finishedSequence);
const sameAddress = (left, right) => left?.origin === right?.origin
  && left?.pathname === right?.pathname;

// No timing-only fallback: all identities and both successful documents must
// be recorded by CDP. An old report without loader/frame telemetry stays failed.
export function classifyIframeDocumentCancellation(request, { requests = [], frameNavigations = [], origin } = {}) {
  if (!origin || request?.method !== 'GET' || !['Image', 'Script'].includes(request.resourceType)
    || request.failed !== true || request.canceled !== true || request.finished !== false
    || request.failure !== 'net::ERR_ABORTED' || request.blockedReason || request.corsError
    || request.releaseEndpoint || request.releaseMutation
    || request.url?.origin !== origin || /(?:^|\/)api(?:\/|$)/u.test(request.url?.pathname || '')
    || (request.status !== null && !(request.status >= 200 && request.status < 300))
    || !request.frameId || !request.loaderId
    || !finite(request.requestTimestamp) || !finite(request.failureTimestamp)
    || !finite(request.startedSequence) || !finite(request.failureSequence)) return null;

  const previousDocument = requests.find((document) => successfulDocument(document, origin)
    && document.frameId === request.frameId && document.loaderId === request.loaderId
    && document.requestTimestamp <= request.requestTimestamp
    && document.finishedTimestamp <= request.requestTimestamp);
  const previousCommit = previousDocument && frameNavigations.find((frame) => frame.frameId === request.frameId
    && frame.loaderId === request.loaderId && Boolean(frame.parentId)
    && frame.sequence > previousDocument.startedSequence && frame.sequence < previousDocument.finishedSequence
    && frame.sequence < request.startedSequence && sameAddress(frame.url, previousDocument.url));
  if (!previousCommit || frameNavigations.some((frame) => frame.frameId === request.frameId
    && frame.sequence > previousCommit.sequence && frame.sequence < request.startedSequence)) return null;

  for (const replacement of requests) {
    if (!successfulDocument(replacement, origin) || replacement.frameId !== request.frameId
      || !replacement.loaderId || replacement.loaderId === request.loaderId
      || !(request.requestTimestamp <= replacement.requestTimestamp
        && replacement.requestTimestamp <= request.failureTimestamp)
      || !(request.startedSequence < replacement.startedSequence
        && replacement.startedSequence < request.failureSequence
        && request.failureSequence < replacement.finishedSequence)) continue;
    // CDP can deliver loadingFinished for the *old* HTML after the parser
    // has already requested scripts. Require the exact committed response,
    // network completion before the resource, and delivery before navigation.
    if (previousDocument.finishedSequence >= request.startedSequence
      && !(finite(previousDocument.responseSequence) && finite(previousDocument.responseTimestamp)
        && previousDocument.startedSequence < previousDocument.responseSequence
        && previousDocument.responseSequence < previousCommit.sequence
        && previousDocument.requestTimestamp <= previousDocument.responseTimestamp
        && previousDocument.responseTimestamp <= previousDocument.finishedTimestamp
        && previousDocument.finishedSequence < replacement.startedSequence)) continue;
    const replacementCommit = frameNavigations.find((frame) => frame.frameId === request.frameId
      && frame.loaderId === replacement.loaderId && frame.parentId === previousCommit.parentId
      && frame.sequence > replacement.startedSequence && frame.sequence < replacement.finishedSequence
      && sameAddress(frame.url, replacement.url));
    if (!replacementCommit) continue;
    // Network.loadingFinished timestamps the response body, not the frame
    // commit. Chromium can finish the new HTML bytes, then cancel an old
    // image, then commit the replacement frame. Accept that order only with
    // the exact old/new loader IDs and the observed pre-commit cancellation.
    // https://chromedevtools.github.io/devtools-protocol/tot/Network/#event-loadingFinished
    const beforeNetworkFinish = request.failureTimestamp <= replacement.finishedTimestamp;
    const beforeFrameCommit = request.failureSequence < replacementCommit.sequence
      && finite(replacement.responseTimestamp) && finite(replacement.responseSequence)
      && replacement.requestTimestamp <= replacement.responseTimestamp
      && replacement.responseTimestamp <= replacement.finishedTimestamp
      && replacement.startedSequence < replacement.responseSequence
      && replacement.responseSequence < request.failureSequence;
    if (!beforeNetworkFinish && !beforeFrameCommit) continue;
    return {
      kind: 'iframe-document-replaced', frameId: request.frameId, parentId: previousCommit.parentId,
      cancellationPhase: beforeNetworkFinish ? 'before-response-finished' : 'before-frame-commit',
      previousLoaderId: request.loaderId, replacementLoaderId: replacement.loaderId,
      previousDocumentRequestId: previousDocument.requestId, replacementDocumentRequestId: replacement.requestId,
      previousCommitSequence: previousCommit.sequence, replacementCommitSequence: replacementCommit.sequence,
      resourceStartedSequence: request.startedSequence, resourceFailureSequence: request.failureSequence,
      replacementStartedSequence: replacement.startedSequence, replacementFinishedSequence: replacement.finishedSequence,
      resourceRequestTimestamp: request.requestTimestamp, resourceFailureTimestamp: request.failureTimestamp,
      replacementRequestTimestamp: replacement.requestTimestamp, replacementFinishedTimestamp: replacement.finishedTimestamp
    };
  }
  return null;
}

// A video can abort its initial probe before receiving headers and immediately
// request a valid byte range. Require the exact next CDP event and a local MP4
// response in the same frame and loader, without accepting other aborted GETs.
export function classifyMediaRangeRetry(request, telemetry) {
  if (request?.method !== 'GET' || request.resourceType !== 'Media' || request.status !== null
    || !request.failed || !request.canceled || request.failure !== 'net::ERR_ABORTED'
    || request.blockedReason || request.corsError || !request.frameId || !request.loaderId
    || !Number.isInteger(request.failureSequence) || !Number.isFinite(request.failureTimestamp)
    || !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+$/u.test(request.url?.origin)
    || !Array.isArray(request.url.queryKeys) || !/^\/uploads\/[^/?#]+\.mp4$/iu.test(request.url?.pathname) || request.url.queryKeys.length) return null;
  const retry = telemetry.requests.find(item => item.startedSequence === request.failureSequence + 1);
  if (!retry || retry.requestId === request.requestId || retry.scenario !== request.scenario
    || retry.frameId !== request.frameId || retry.loaderId !== request.loaderId
    || retry.url.origin !== request.url.origin || retry.url.pathname !== request.url.pathname || !Array.isArray(retry.url.queryKeys) || retry.url.queryKeys.length
    || retry.method !== 'GET' || retry.resourceType !== 'Media' || retry.status !== 206 || retry.mimeType !== 'video/mp4'
    || !(retry.requestTimestamp >= request.failureTimestamp && retry.requestTimestamp - request.failureTimestamp <= 0.1)) return null;
  return { retryRequestId: retry.requestId, responseStatus: retry.status, mimeType: retry.mimeType };
}

// A scenario can finish before the replacement Document. Remove only the exact
// generated counter; an initial failure may disappear only with new CDP proof.
// A later allowance/interception cannot retroactively erase an actual failure.
export function reconcileScenarioNetworkIssues(issues, initialFailures, lateFailures, telemetry) {
  const unresolved = new Set(lateFailures);
  for (const request of initialFailures) {
    if (!unresolved.has(request) && !classifyIframeDocumentCancellation(request, telemetry)
      && !classifyMediaRangeRetry(request, telemetry)) unresolved.add(request);
  }
  const reconciled = [...issues];
  if (initialFailures.length) {
    const index = reconciled.lastIndexOf(`network-errors:${initialFailures.length}`);
    if (index !== -1) reconciled.splice(index, 1);
  }
  if (unresolved.size) reconciled.push(`network-errors:${unresolved.size}`);
  return reconciled;
}
