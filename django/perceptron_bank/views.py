import json

import numpy as np
from django.http import HttpResponseBadRequest, JsonResponse
from django.views.decorators.http import require_GET, require_POST

from .training import load_matrix, predict_scores


@require_GET
def bank_info(request):
    perceptrons, W, b = load_matrix()
    return JsonResponse(
        {
            "count": len(perceptrons),
            "dim": int(W.shape[1]) if W.size else 0,
            "paramsInDb": int(W.size + b.size) if W.size else 0,
            "labels": [p.label for p in perceptrons[:50]],
        }
    )


@require_POST
def predict(request):
    try:
        body = json.loads(request.body.decode("utf-8") or "{}")
        features = body["features"]
        topk = int(body.get("topk", 5))
    except (KeyError, TypeError, ValueError, json.JSONDecodeError):
        return HttpResponseBadRequest('JSON attendu : {"features": [f1, ..., fdim], "topk": 5}')
    try:
        perceptrons, scores = predict_scores(features)
    except ValueError as e:
        return HttpResponseBadRequest(str(e))
    topk = max(1, min(topk, len(perceptrons)))
    order = np.argsort(-scores)[:topk]
    return JsonResponse(
        {
            "results": [
                {"index": perceptrons[i].index, "label": perceptrons[i].label, "score": round(float(scores[i]), 6)}
                for i in order
            ]
        }
    )
