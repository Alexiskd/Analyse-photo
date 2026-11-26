import numpy as np
from django.core.management.base import BaseCommand
from django.db import transaction

from perceptron_bank.models import Perceptron, Weight


class Command(BaseCommand):
    help = "Crée N perceptrons (défaut 4000) ; chaque poids et le biais sont une ligne de la table Weight."

    def add_arguments(self, parser):
        parser.add_argument("--count", type=int, default=4000)
        parser.add_argument("--dim", type=int, default=16)
        parser.add_argument("--reset", action="store_true", help="Vide la banque avant de re-seeder.")

    @transaction.atomic
    def handle(self, *args, **opts):
        count = opts["count"]
        dim = opts["dim"]
        if count <= 0 or dim <= 0:
            raise ValueError("--count et --dim doivent être > 0")
        if opts["reset"]:
            Perceptron.objects.all().delete()
        elif Perceptron.objects.exists():
            raise ValueError("banque déjà remplie : relancez avec --reset")
        Perceptron.objects.bulk_create(
            [Perceptron(index=i, label=f"class-{i}", dim=dim) for i in range(count)],
            batch_size=1000,
        )
        perceptrons = list(Perceptron.objects.order_by("index").only("id", "index"))
        rng = np.random.default_rng(0)
        weights = []
        for p in perceptrons:
            for pos, v in enumerate(rng.normal(0.0, 0.01, size=dim + 1)):
                weights.append(Weight(perceptron_id=p.id, position=pos, value=float(v)))
        Weight.objects.bulk_create(weights, batch_size=10000)
        self.stdout.write(self.style.SUCCESS(f"{count} perceptrons × ({dim} poids + 1 biais) = {len(weights)} paramètres en base."))
