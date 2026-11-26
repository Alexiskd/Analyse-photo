from django.urls import include, path

urlpatterns = [
    path("", include("perceptron_bank.urls")),
]
