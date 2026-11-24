"""Routes du service : santé, photo -> tableau numpy JSON, détourage par l'API Claude."""
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from . import core


def _pixels(request) -> int:
    try:
        return int(request.POST.get("pixels") or request.GET.get("pixels") or core.DEFAULT_PIXELS)
    except ValueError:
        return core.DEFAULT_PIXELS


def _image(request) -> bytes:
    f = request.FILES.get("file")
    if not f:
        raise core.CutoutError("Aucune photo reçue (champ « file »).", 400)
    return f.read()


def _error(e: core.CutoutError) -> JsonResponse:
    return JsonResponse({"message": str(e)}, status=e.status, json_dumps_params={"ensure_ascii": False})


@require_GET
def health(_request):
    return JsonResponse({"ok": True, "engine": "django-numpy"})


@csrf_exempt
@require_POST
def ndarray(request):
    """Photo réduite en tableau équivalent numpy JSON : {shape: [h, w, 3], dtype: uint8, data}."""
    try:
        arr = core.reduce(core.load_rgb(_image(request)), _pixels(request))
    except core.CutoutError as e:
        return _error(e)
    return JsonResponse(core.to_json(arr))


@csrf_exempt
@require_POST
def cutout(request):
    """Détourage par l'API Claude : masque [h, w] en JSON équivalent numpy."""
    try:
        return JsonResponse(core.cutout(_image(request), _pixels(request)), json_dumps_params={"ensure_ascii": False})
    except core.CutoutError as e:
        return _error(e)
