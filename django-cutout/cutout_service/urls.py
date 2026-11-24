from django.urls import path

from cutout import views

urlpatterns = [
    path("api/health", views.health),
    path("api/ndarray", views.ndarray),
    path("api/cutout", views.cutout),
]
