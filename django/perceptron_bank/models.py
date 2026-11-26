from django.db import models


class Perceptron(models.Model):
    index = models.PositiveIntegerField(unique=True)
    label = models.CharField(max_length=200, default="")
    dim = models.PositiveIntegerField()
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["index"]

    def __str__(self):
        return f"perceptron-{self.index} ({self.label})"


class Weight(models.Model):
    perceptron = models.ForeignKey(Perceptron, on_delete=models.CASCADE, related_name="weights")
    position = models.PositiveIntegerField()
    value = models.FloatField()

    class Meta:
        ordering = ["perceptron_id", "position"]
        constraints = [
            models.UniqueConstraint(fields=["perceptron", "position"], name="unique_perceptron_position"),
        ]

    def __str__(self):
        return f"w[{self.perceptron_id}][{self.position}]={self.value}"
