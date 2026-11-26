from django.urls import path

from . import views

app_name = "perceptron_bank"

urlpatterns = [
    path("api/bank/", views.bank_info, name="bank-info"),
    path("api/predict/", views.predict, name="predict"),
]
