#include "KPMeadowActor.h"
#include "Components/HierarchicalInstancedStaticMeshComponent.h"
#include "Components/SceneComponent.h"
#include "Engine/StaticMesh.h"

AKPMeadowActor::AKPMeadowActor()
{
	PrimaryActorTick.bCanEverTick = false;
	RootComponent = CreateDefaultSubobject<USceneComponent>(TEXT("Root"));
}

void AKPMeadowActor::Rebuild()
{
	TArray<UHierarchicalInstancedStaticMeshComponent*> Old;
	GetComponents(Old);
	for (UHierarchicalInstancedStaticMeshComponent* C : Old)
	{
		RemoveInstanceComponent(C);
		C->DestroyComponent();
	}

	TArray<UHierarchicalInstancedStaticMeshComponent*> Parts;
	for (UStaticMesh* Mesh : Meshes)
	{
		if (!Mesh)
		{
			continue;
		}
		UHierarchicalInstancedStaticMeshComponent* C = NewObject<UHierarchicalInstancedStaticMeshComponent>(this, NAME_None, RF_Transactional);
		C->SetStaticMesh(Mesh);
		C->SetMobility(RootComponent && RootComponent->Mobility != EComponentMobility::Static ? EComponentMobility::Movable : EComponentMobility::Static); // в игре карту сажаем на ходу
		C->SetCollisionEnabled(ECollisionEnabled::NoCollision);   // трава не мешает щелчкам по постройкам
		C->SetCastShadow(bShadows);
		// трава не участвует в расчёте отражённого света и полей расстояний: на вид не влияет, а кадр ускоряет заметно
		C->bAffectDistanceFieldLighting = false;
		C->bAffectDynamicIndirectLighting = false;
		C->bVisibleInRayTracing = false;
		C->SetCullDistances(CullStart, CullEnd);
		C->SetupAttachment(RootComponent);
		AddInstanceComponent(C);
		C->RegisterComponent();
		Parts.Add(C);
	}
	if (Parts.Num() == 0)
	{
		return;
	}

	FRandomStream Rnd(Seed);
	const FVector2D Shift(Rnd.FRandRange(0.f, 1000.f), Rnd.FRandRange(0.f, 1000.f));
	int32 Planted = 0;
	if (RectSize.X > 0.f && RectSize.Y > 0.f)
	{
		// поле: ровная густая посадка рядами
		const FRotator Turn(0.f, RectYaw, 0.f);
		for (; Planted < Count; ++Planted)
		{
			const FVector Local(Rnd.FRandRange(-0.5f, 0.5f) * RectSize.X, Rnd.FRandRange(-0.5f, 0.5f) * RectSize.Y, 0.f);
			const FVector P = RectCenter + Turn.RotateVector(Local);
			bool bSkip = false;
			for (const FVector& K : Keepouts)
			{
				if (FVector2D::DistSquared(FVector2D(P.X, P.Y), FVector2D(K.X, K.Y)) < K.Z * K.Z) { bSkip = true; break; }
			}
			if (bSkip) { continue; }
			const float S = Rnd.FRandRange(MinScale, MaxScale);
			Parts[Rnd.RandRange(0, Parts.Num() - 1)]->AddInstance(FTransform(FRotator(0.f, Rnd.FRandRange(0.f, 360.f), 0.f), FVector(P.X, P.Y, 0.f), FVector(S)));
		}
		UE_LOG(LogTemp, Display, TEXT("KP_MEADOW %s: %d"), *GetActorLabel(), Planted);
		return;
	}
	for (int32 Try = 0; Try < Count * 12 && Planted < Count; ++Try)
	{
		// ближе к замку гуще: туда смотрит игрок
		const float R = Inner + (Outer - Inner) * FMath::Pow(Rnd.FRand(), 1.6f);
		const float A = Rnd.FRandRange(0.f, 2.f * PI);
		const float X = R * FMath::Cos(A);
		const float Y = R * FMath::Sin(A);
		if (FMath::Abs(X) < Inner && FMath::Abs(Y) < Inner)
		{
			continue;
		}
		if (LimitMax.X > LimitMin.X && (X < LimitMin.X || X > LimitMax.X || Y < LimitMin.Y || Y > LimitMax.Y))
		{
			continue;
		}
		const float Noise = FMath::PerlinNoise2D((FVector2D(X, Y) + Shift) / FMath::Max(50.f, NoiseScale)) * 0.5f + 0.5f;
		if (Rnd.FRand() < Patchiness * (1.f - Noise) * 1.6f)
		{
			continue;
		}
		bool bBlocked = false;
		for (const FVector& K : Keepouts)
		{
			if (FVector2D::DistSquared(FVector2D(X, Y), FVector2D(K.X, K.Y)) < K.Z * K.Z)
			{
				bBlocked = true;
				break;
			}
		}
		if (bBlocked)
		{
			continue;
		}
		// соседние кустики одного вида: настоящая трава растёт куртинами
		const float Kind = FMath::PerlinNoise2D((FVector2D(Y, X) + Shift) / 350.f) * 0.5f + 0.5f;
		const int32 Index = FMath::Clamp(FMath::FloorToInt32(Kind * Parts.Num() + Rnd.FRandRange(-0.6f, 0.6f)), 0, Parts.Num() - 1);
		const float S = Rnd.FRandRange(MinScale, MaxScale);
		Parts[Index]->AddInstance(FTransform(FRotator(0.f, Rnd.FRandRange(0.f, 360.f), 0.f), FVector(X, Y, 0.f), FVector(S, S, S * Rnd.FRandRange(0.8f, 1.2f))));
		++Planted;
	}
	UE_LOG(LogTemp, Display, TEXT("KP_MEADOW %s: %d"), *GetActorLabel(), Planted);
}
